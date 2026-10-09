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
import { formatDuration } from "../lib/duration.ts";
import { getRuntime } from "../runtime/index.ts";
import { conversationOf, createChat, systemMessage } from "../sessions/service.ts";
import { fireOneHeartbeat } from "./heartbeat.ts";
import { MAX_CONSECUTIVE_FAILURES, awaitOutcome, type RunOutcome } from "./outcome.ts";
import { createRepeating } from "./interval.ts";

// A run that failed with a retryable error (the model call's own retries are already spent) is retried
// after the delay for how many runs in a row have failed, instead of waiting for the next cron slot.
// Past the ladder's end the last delay repeats.
const RETRY_LADDER_MS = [5, 15, 30].map((minutes) => minutes * 60 * 1000);

export { MAX_CONSECUTIVE_FAILURES };

// A run starting this much later than its due time is told how late it is.
const LATE_THRESHOLD_MS = 10 * 60 * 1000;

// Gap between starting jobs that are due together (e.g. after a long sleep), so they don't hit the model provider at once.
const CATCHUP_GAP_MS = 5_000;

// Settles a job's failure count once its run has ended, and decides what happens next. Exported for direct unit testing.
export function recordJobOutcome(job: Job, sessionId: string, outcome: RunOutcome): void {
  if (job.runOnce) return; // already deleted itself before the run started
  if (outcome.kind === "pending") return;
  if (outcome.kind === "finished") return resetJobFailures(job.id);
  if (outcome.kind === "stopped") return;
  const failures = recordJobFailure(job.id);

  if (failures >= MAX_CONSECUTIVE_FAILURES) {
    try {
      deactivateJob(job.id);
    } catch {
      return; // deactivated or removed in the meantime
    }
    void notify({
      title: "Scheduled task deactivated",
      message: `"${job.name}" failed ${failures} runs in a row and was deactivated. Last error: ${outcome.message ?? "unknown"}`,
      sessionId,
    });
    return;
  }
  if (outcome.retryable) {
    rescheduleSooner(job.id, RETRY_LADDER_MS[Math.min(failures, RETRY_LADDER_MS.length) - 1]!);
  } else {
    void notify({ title: "Scheduled task failed", message: `"${job.name}" failed: ${outcome.message ?? "unknown error"}`, sessionId });
  }
}

// A run is a new chat each time, tagged trigger "scheduled": unattended, so a call that needs approval is denied.
async function runJob(job: Job): Promise<{ sessionId: string; done: Promise<void> }> {
  // A job pinned to another provider/model must not inherit the default's reasoning effort, which may be invalid there.
  const pinned = job.provider || job.model;
  const session = await createChat({
    provider: job.provider ?? undefined,
    model: job.model ?? undefined,
    reasoningEffort: job.reasoningEffort ?? (pinned ? null : undefined),
    trigger: "scheduled",
    title: job.name,
    jobId: job.id,
    allowedTools: job.allowedTools,
    mode: job.mode,
    projectId: job.projectId,
  });
  // Measured before markRun moves nextRunAt forward. A retry-pending job is late relative to the retry time.
  const lateMs = job.nextRunAt ? Date.now() - new Date(job.nextRunAt).getTime() : 0;
  const late = lateMs > LATE_THRESHOLD_MS ? ` (started ${formatDuration(lateMs)} late)` : "";
  // Advanced (or deleted, for run-once) before the run starts so a long run cannot be picked up again.
  if (job.runOnce) deleteJob(job.id);
  else markRun(job.id);
  await getRuntime().submit(conversationOf(session.id), {
    text: systemMessage("scheduled", `${job.goal}${late}`),
    requestId: `job:${job.id}:${session.id}`,
    whenBusy: "reject",
  });
  const done = awaitOutcome(session.id).then((outcome) => recordJobOutcome(job, session.id, outcome));
  return { sessionId: session.id, done };
}

// True while a dispatch is still starting its jobs; an overlapping tick would re-list jobs not yet advanced.
let dispatching = false;

// Starts every due job and heartbeat and resolves once all their runs finish. Jobs run concurrently, so a
// long job never delays or duplicates the others, and the returned promise need not be awaited.
export async function runDueJobs(gapMs = CATCHUP_GAP_MS): Promise<string[]> {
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
      if (job.targetSessionId) {
        runs.push(
          fireOneHeartbeat(job.targetSessionId).catch((err) =>
            console.error(`heartbeat error (session ${job.targetSessionId}):`, err)
          )
        );
        continue;
      }
      try {
        const { done } = await runJob(job);
        ranJobIds.push(job.id);
        runs.push(done.catch((err) => console.error(`scheduled job ${job.id} run error:`, err)));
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
export async function triggerJob(id: string): Promise<string> {
  const job = getJob(id);
  if (!job) throw new Error(`Unknown job "${id}"`);
  // Running an unreviewed proposal on demand would defeat the review step.
  if (job.status !== "approved") throw new Error(`Job "${id}" is not approved`);
  const { sessionId, done } = await runJob(job);
  done.catch((err) => console.error("job run error:", err));
  return sessionId;
}

const ticker = createRepeating(() => () => {
  runDueJobs().catch((err) => console.error("scheduler tick error:", err));
});

export const startSchedulerTick = ticker.start;
export const stopSchedulerTick = ticker.stop;
