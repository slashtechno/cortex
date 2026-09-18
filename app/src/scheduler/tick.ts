import { createSession, getSession } from "../db/sessions.ts";
import { appendEvent, getSnapshot } from "../db/events.ts";
import { startRun } from "../run/startRun.ts";
import { loadConfig, requireDefaultModel } from "../config/load.ts";
import { listDueJobs, markRun, rescheduleSooner, deleteJob, getJob, type Job } from "./jobs.ts";
import type { ToolDef, PermissionCheck } from "../run/loop.ts";

// A run that failed on a transient/network-shaped error (the model call's own retries already
// exhausted their ~few-minute backoff — see run/loop.ts) gets one same-day retry instead of
// waiting for the job's normal cron cadence. A non-retryable failure (bad prompt, tool error,
// auth) wouldn't be fixed by trying again, so it's left alone.
const RETRY_DELAY_MS = 30 * 60 * 1000;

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
  appendEvent(session.id, { type: "user.message", text: job.goal, source: "scheduled" });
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
  for (const job of due) {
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

export function startSchedulerTick(opts: { tools: ToolSource; checkPermission?: PermissionCheck }, intervalMs = 30_000) {
  if (tickHandle) return;
  tickHandle = setInterval(() => {
    runDueJobs(opts).catch((err) => console.error("scheduler tick error:", err));
  }, intervalMs);
}

export function stopSchedulerTick() {
  if (tickHandle) clearInterval(tickHandle);
  tickHandle = null;
}
