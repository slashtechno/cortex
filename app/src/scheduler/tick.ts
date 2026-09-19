import { createSession, getSession } from "../db/sessions.ts";
import { appendEvent, getSnapshot } from "../db/events.ts";
import { startRun } from "../run/startRun.ts";
import { loadConfig, requireDefaultModel } from "../config/load.ts";
import { listDueJobs, markRun, rescheduleSooner, deleteJob, getJob, type Job } from "./jobs.ts";
import type { ToolDef, PermissionCheck } from "../run/loop.ts";
import { reconcileStaleRunningSessions, formatDuration } from "../run/resumeRecovery.ts";

// A run that failed on a transient/network-shaped error (the model call's own retries already
// exhausted their ~few-minute backoff — see run/loop.ts) gets one same-day retry instead of
// waiting for the job's normal cron cadence. A non-retryable failure (bad prompt, tool error,
// auth) wouldn't be fixed by trying again, so it's left alone.
const RETRY_DELAY_MS = 30 * 60 * 1000;

// A catch-up run firing this much later than its own nextRunAt gets told so (see runJob's
// lateBy) — covers both a sleep-caused delay and an ordinary tick-cadence delay, no need to
// gate this on resume detection specifically.
const LATE_THRESHOLD_MS = 10 * 60 * 1000;

// Gap between jobs in the same tick when more than one is due at once — e.g. several routines
// coming due together after a long sleep. A plain constant, same precedent as RETRY_DELAY_MS:
// not worth a config knob for a personal instance, just enough to avoid hitting the same model
// provider with simultaneous requests the moment the lid opens.
const CATCHUP_GAP_MS = 5_000;

// setInterval's callback firing late by far more than intervalMs is itself the signal a host
// suspend happened — Bun/Node timers don't advance during a suspend, so the wall-clock gap
// between ticks, if huge, means the process was asleep, not just that the event loop was busy.
// The multiplier alone isn't safe at a short interval (loop_interval_seconds defaults to 5s, so
// intervalMs*3 would trip on an ordinary GC pause or slow query) — the floor is picked from the
// bug this exists to catch: both observed live failures involved sleeps of 1h49m+ against a
// [model].timeout_s of 120s, so a 60s floor easily separates "asleep" from "briefly busy" while
// staying well under any real suspend.
const RESUME_GAP_FLOOR_MS = 60_000;

// Exported for direct unit testing with fake numbers, no real timers involved.
export function detectResumeGap(lastTickAt: number, now: number, intervalMs: number): number | null {
  const gap = now - lastTickAt;
  const threshold = Math.max(intervalMs * 3, RESUME_GAP_FLOOR_MS);
  if (gap <= threshold) return null;
  return gap - intervalMs;
}

// Exported for direct unit testing without a real network failure to trigger it.
export function retryLaterIfTransientFailure(job: Job, sessionId: string): void {
  if (job.runOnce) return; // already deleted itself before the run started
  const session = getSession(sessionId);
  if (session?.status !== "ERROR") return;
  const lastError = getSnapshot(sessionId)
    .filter((e) => e.payload.type === "error")
    .at(-1);
  if (lastError?.payload.type === "error" && lastError.payload.retryable) {
    rescheduleSooner(job.id, RETRY_DELAY_MS);
  }
}

// Fires the SAME startRun() chat uses, tagged trigger:"scheduled" — one run
// shape, not a separate scheduled-run code path (named DRY requirement).
type ToolSource = ToolDef[] | (() => Promise<ToolDef[]>);

async function runJob(
  job: Job,
  opts: { tools: ToolSource; checkPermission?: PermissionCheck }
): Promise<{ sessionId: string; done: Promise<void> }> {
  const cfg = await loadConfig();
  const defaults = requireDefaultModel(cfg);
  const provider = job.provider ?? defaults.provider;
  const model = job.model ?? defaults.name;
  // Pinned alongside provider/model, same fallback shape — a job pinned to a different
  // provider/model than the current default must not inherit that default's reasoning-effort
  // value, which may not even be a valid option for the job's own pinned model. "" is
  // config.toml's "explicitly cleared" sentinel (see routes/settings.ts) -- collapses to null.
  const reasoningEffort = job.reasoningEffort ?? (cfg.model?.reasoning_effort || null);

  // jobId ties this session back to the job that spawned it — the sidebar/approval UI groups on
  // this instead of matching on title text (see shared/src/types.ts's Session.jobId).
  const session = createSession({
    provider,
    model,
    reasoningEffort,
    trigger: "scheduled",
    title: job.name,
    jobId: job.id,
  });
  // Computed before markRun advances next_run_at forward — job.nextRunAt here is still the due
  // timestamp this fire is answering. A retryPending job's lateness is measured from the
  // pulled-in retry time, not the original cron slot, since that's the time this fire promised.
  const lateMs = job.nextRunAt ? Date.now() - new Date(job.nextRunAt).getTime() : 0;
  const lateBy = lateMs > LATE_THRESHOLD_MS ? formatDuration(lateMs) : undefined;
  appendEvent(session.id, { type: "user.message", text: job.goal, source: "scheduled", lateBy });
  // A one-shot job never reappears in listDueJobs — deleted before the run starts, same as
  // markRun advancing next_run_at forward before the run starts for a recurring job, so a
  // long-running job can't be picked up again mid-run.
  if (job.runOnce) deleteJob(job.id);
  else markRun(job.id);
  const tools = typeof opts.tools === "function" ? await opts.tools() : opts.tools;
  const done = startRun(session.id, { tools, checkPermission: opts.checkPermission });
  return { sessionId: session.id, done };
}

export async function runDueJobs(opts: { tools: ToolSource; checkPermission?: PermissionCheck }): Promise<string[]> {
  const due = listDueJobs();
  const ranJobIds: string[] = [];
  for (let i = 0; i < due.length; i++) {
    // Only between jobs, never before the first — a single due job (the overwhelming common
    // case) shouldn't pay a gap it has no one to avoid stampeding.
    if (i > 0) await new Promise((resolve) => setTimeout(resolve, CATCHUP_GAP_MS));
    const job = due[i]!;
    const { sessionId, done } = await runJob(job, opts);
    await done;
    retryLaterIfTransientFailure(job, sessionId);
    ranJobIds.push(job.id);
  }
  return ranJobIds;
}

// Manual "run now" trigger — same startRun() as the tick and chat, but fire-and-forget:
// the caller gets the session id back immediately and follows the run via SSE, instead
// of the HTTP request blocking for the whole run like the tick's sequential await does.
export async function triggerJob(
  id: string,
  opts: { tools: ToolSource; checkPermission?: PermissionCheck }
): Promise<string> {
  const job = getJob(id);
  if (!job) throw new Error(`Unknown job "${id}"`);
  // A proposed job hasn't been reviewed yet — running it on demand would defeat the entire
  // point of the review step, same as it can't fire on its own schedule either.
  if (job.status !== "approved") throw new Error(`Job "${id}" is not approved`);
  const { sessionId, done } = await runJob(job, opts);
  done.catch((err) => console.error("job run error:", err));
  return sessionId;
}

let tickHandle: ReturnType<typeof setInterval> | null = null;
let currentOpts: { tools: ToolSource; checkPermission?: PermissionCheck } | null = null;
let currentIntervalMs = 30_000;

export function startSchedulerTick(opts: { tools: ToolSource; checkPermission?: PermissionCheck }, intervalMs = 30_000) {
  if (tickHandle) return;
  currentOpts = opts;
  currentIntervalMs = intervalMs;
  // Seeded to "now" at start, not 0 — a 0 seed would make the very first fire compute a
  // decades-long gap and reconcile every RUNNING session as if the machine had just woken up.
  let lastTickAt = Date.now();
  tickHandle = setInterval(() => {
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
        // Same-day retry for whichever of those sessions came from a recurring job — markRun
        // already advanced next_run_at to the cron's next occurrence before the run started, so
        // without this the aborted run is otherwise lost until then.
        for (const sessionId of reconciled) {
          const jobId = getSession(sessionId)?.jobId;
          const job = jobId ? getJob(jobId) : null;
          if (job) retryLaterIfTransientFailure(job, sessionId);
        }
      }
      await runDueJobs(opts);
    })().catch((err) => console.error("scheduler tick error:", err));
  }, intervalMs);
}

export function stopSchedulerTick() {
  if (tickHandle) clearInterval(tickHandle);
  tickHandle = null;
}

// A Settings write to agent.loop_interval_seconds — not a sleep/resume — so re-seeding
// lastTickAt to "now" here is correct: there's no real gap to detect, just a deliberate interval
// change. No-ops if the tick was never started (schedule.enabled === false).
export function restartSchedulerTick(intervalMs?: number) {
  if (!currentOpts) return;
  const opts = currentOpts;
  stopSchedulerTick();
  startSchedulerTick(opts, intervalMs ?? currentIntervalMs);
}
