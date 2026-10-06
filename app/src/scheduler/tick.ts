import { createSession, getSession } from "../db/sessions.ts";
import { appendEvent, getSnapshot } from "../db/events.ts";
import { startRun } from "../run/startRun.ts";
import { loadConfig, requireDefaultModel } from "../config/load.ts";
import {
  listDueJobs,
  markRun,
  rescheduleSooner,
  deleteJob,
  deactivateJob,
  getJob,
  recordJobFailure,
  resetJobFailures,
  type Job,
} from "./jobs.ts";
import { notify } from "../notifications/notify.ts";
import { reconcileStaleRunningSessions } from "../run/recovery.ts";
import { USER_STOPPED } from "../run/failRun.ts";
import { formatDuration } from "../lib/duration.ts";
import { createRepeating, resolveTools, type SchedulerOpts } from "./interval.ts";

// A run that failed with a retryable error (the model call's own retries are already spent) is retried
// after the delay for how many runs in a row have failed, instead of waiting for the next cron slot.
// Past the ladder's end the last delay repeats.
const RETRY_LADDER_MS = [5, 15, 30].map((minutes) => minutes * 60 * 1000);

// A job that fails this many runs in a row is deactivated, so a broken task cannot fire forever.
export const MAX_CONSECUTIVE_FAILURES = 10;

// A run starting this much later than its due time is told how late it is.
const LATE_THRESHOLD_MS = 10 * 60 * 1000;

// Gap between starting jobs that are due together (e.g. after a long sleep), so they don't hit the model provider at once.
const CATCHUP_GAP_MS = 5_000;

// Timers do not advance while the host is suspended, so a tick arriving far later than its
// interval means the machine slept. The floor keeps a GC pause or slow query at a short
// interval from reading as a sleep; real suspends are far longer than 60s.
const RESUME_GAP_FLOOR_MS = 60_000;

// Exported for direct unit testing with fake numbers, no real timers involved.
export function detectResumeGap(lastTickAt: number, now: number, intervalMs: number): number | null {
  const gap = now - lastTickAt;
  const threshold = Math.max(intervalMs * 3, RESUME_GAP_FLOOR_MS);
  if (gap <= threshold) return null;
  return gap - intervalMs;
}

// Runs already settled. A run reaches recordJobOutcome twice when a sleep reconcile settles it and the
// aborted run then finishes on its own.
const settledSessions = new Set<string>();

// Settles a job's failure count once its run has ended, and decides what happens next. Exported for
// direct unit testing without a real network failure to trigger it.
export function recordJobOutcome(job: Job, sessionId: string): void {
  if (job.runOnce) return; // already deleted itself before the run started
  if (settledSessions.has(sessionId)) return;
  const session = getSession(sessionId);
  if (session?.status === "FINISHED") {
    settledSessions.add(sessionId);
    return resetJobFailures(job.id);
  }
  if (session?.status !== "ERROR") return;
  settledSessions.add(sessionId);

  const lastError = getSnapshot(sessionId)
    .filter((e) => e.payload.type === "error")
    .at(-1);
  const failure = lastError?.payload.type === "error" ? lastError.payload : undefined;
  // A person pressing Stop is neither a failure of the job nor news.
  if (failure?.message === USER_STOPPED) return;
  const failures = recordJobFailure(job.id);

  if (failures >= MAX_CONSECUTIVE_FAILURES) {
    try {
      deactivateJob(job.id);
    } catch {
      return; // deactivated or removed in the meantime
    }
    void notify({
      title: "Scheduled task deactivated",
      message: `"${job.name}" failed ${failures} runs in a row and was deactivated. Last error: ${failure?.message ?? "unknown"}`,
      sessionId,
    });
    return;
  }
  if (failure?.retryable) {
    rescheduleSooner(job.id, RETRY_LADDER_MS[Math.min(failures, RETRY_LADDER_MS.length) - 1]!);
  } else {
    void notify({
      title: "Scheduled task failed",
      message: `"${job.name}" failed: ${failure?.message ?? "unknown error"}`,
      sessionId,
    });
  }
}

// Scheduled runs go through the same startRun() as chat, tagged trigger "scheduled".
async function runJob(job: Job, opts: SchedulerOpts): Promise<{ sessionId: string; done: Promise<void> }> {
  const cfg = await loadConfig();
  const defaults = requireDefaultModel(cfg);
  const provider = job.provider ?? defaults.provider;
  const model = job.model ?? defaults.name;
  // A job pinned to another provider/model must not inherit the default's reasoning effort, which
  // may be invalid there. "" is the config's "cleared" sentinel and collapses to null.
  const reasoningEffort = job.reasoningEffort ?? (cfg.model?.reasoning_effort || null);

  const session = createSession({
    provider,
    model,
    reasoningEffort,
    trigger: "scheduled",
    title: job.name,
    jobId: job.id,
    allowedTools: job.allowedTools,
  });
  // Measured before markRun moves nextRunAt forward. A retry-pending job is late relative to the retry time.
  const lateMs = job.nextRunAt ? Date.now() - new Date(job.nextRunAt).getTime() : 0;
  const lateBy = lateMs > LATE_THRESHOLD_MS ? formatDuration(lateMs) : undefined;
  appendEvent(session.id, { type: "user.message", text: job.goal, source: "scheduled", lateBy });
  // Advanced (or deleted, for run-once) before the run starts so a long run cannot be picked up again.
  if (job.runOnce) deleteJob(job.id);
  else markRun(job.id);
  const tools = await resolveTools(opts.tools);
  const done = startRun(session.id, { tools, checkPermission: opts.checkPermission });
  return { sessionId: session.id, done };
}

// True while a dispatch is still starting its jobs; an overlapping tick would re-list jobs not yet advanced.
let dispatching = false;

// Starts every due job and resolves once all their runs finish. Jobs run concurrently, so a
// long job never delays or duplicates the others, and the returned promise need not be awaited.
export async function runDueJobs(opts: SchedulerOpts, gapMs = CATCHUP_GAP_MS): Promise<string[]> {
  if (dispatching) return [];
  dispatching = true;
  const ranJobIds: string[] = [];
  const runs: Promise<void>[] = [];
  try {
    const due = listDueJobs();
    for (let i = 0; i < due.length; i++) {
      // A single due job (the common case) pays no gap.
      if (i > 0) await new Promise((resolve) => setTimeout(resolve, gapMs));
      // The list is a snapshot; the job may have been deactivated, deleted or advanced during the gap.
      const job = getJob(due[i]!.id);
      if (!job || job.status !== "approved" || !job.nextRunAt || job.nextRunAt > new Date().toISOString()) continue;
      try {
        const { sessionId, done } = await runJob(job, opts);
        ranJobIds.push(job.id);
        runs.push(
          done
            .then(() => recordJobOutcome(job, sessionId))
            .catch((err) => console.error(`scheduled job ${job.id} run error:`, err))
        );
      } catch (err) {
        console.error(`scheduled job ${job.id} failed to start:`, err);
      }
    }
  } finally {
    dispatching = false;
  }
  await Promise.all(runs);
  return ranJobIds;
}

// Manual "run now": returns the session id immediately and the caller follows the run over SSE.
export async function triggerJob(id: string, opts: SchedulerOpts): Promise<string> {
  const job = getJob(id);
  if (!job) throw new Error(`Unknown job "${id}"`);
  // Running an unreviewed proposal on demand would defeat the review step.
  if (job.status !== "approved") throw new Error(`Job "${id}" is not approved`);
  const { sessionId, done } = await runJob(job, opts);
  done.catch((err) => console.error("job run error:", err));
  return sessionId;
}

const ticker = createRepeating((opts, intervalMs) => {
  // Seeded to now, not 0, or the first tick would read as a decades-long sleep.
  let lastTickAt = Date.now();
  return () => {
    const now = Date.now();
    const asleepForMs = detectResumeGap(lastTickAt, now, intervalMs);
    lastTickAt = now;
    (async () => {
      if (asleepForMs != null) {
        const { reconciled } = reconcileStaleRunningSessions(asleepForMs);
        if (reconciled.length) {
          console.log(
            `Resumed from sleep (~${formatDuration(asleepForMs)}); reconciled ${reconciled.length} stale RUNNING session(s).`
          );
        }
        // A recurring job's next_run_at already moved past the aborted run, so it gets its retry here.
        for (const sessionId of reconciled) {
          const jobId = getSession(sessionId)?.jobId;
          const job = jobId ? getJob(jobId) : null;
          if (job) recordJobOutcome(job, sessionId);
        }
      }
      await runDueJobs(opts);
    })().catch((err) => console.error("scheduler tick error:", err));
  };
});

export const startSchedulerTick = ticker.start;
export const stopSchedulerTick = ticker.stop;
// Re-seeds the sleep detector, which is right for a deliberate interval change from Settings.
export const restartSchedulerTick = ticker.restart;
