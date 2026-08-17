import { createSession } from "../db/sessions.ts";
import { appendEvent } from "../db/events.ts";
import { startRun } from "../run/startRun.ts";
import { loadConfig, requireDefaultModel } from "../config/load.ts";
import { listDueJobs, markRun, deleteJob, getJob, type Job } from "./jobs.ts";
import type { ToolDef, PermissionCheck } from "../run/loop.ts";

// Fires the SAME startRun() chat uses, tagged trigger:"scheduled" — one run
// shape, not a separate scheduled-run code path (named DRY requirement).
type ToolSource = ToolDef[] | ((mode: "basic" | "ask" | "dangerous") => Promise<ToolDef[]>);

async function runJob(
  job: Job,
  opts: { tools: ToolSource; checkPermission?: PermissionCheck }
): Promise<{ sessionId: string; done: Promise<void> }> {
  const cfg = await loadConfig();
  const defaults = requireDefaultModel(cfg);
  const provider = job.provider ?? defaults.provider;
  const model = job.model ?? defaults.name;
  // The job's OWN mode, recorded at creation time, not the current global default.
  const mode = job.mode;
  // Not snapshotted per-job (unlike mode/provider/model) — always the current default, since
  // there's no propose_scheduled_task arg or Schedule page field for it yet. "" is config.toml's
  // "explicitly cleared" sentinel (see routes/settings.ts) -- collapses to null via `||`.
  const reasoningEffort = cfg.model?.reasoning_effort || null;

  const session = createSession({ provider, model, mode, reasoningEffort, trigger: "scheduled", title: job.name });
  appendEvent(session.id, { type: "user.message", text: job.goal });
  // A one-shot job never reappears in listDueJobs — deleted before the run starts, same as
  // markRun advancing next_run_at forward before the run starts for a recurring job, so a
  // long-running job can't be picked up again mid-run.
  if (job.runOnce) deleteJob(job.id);
  else markRun(job.id);
  const tools = typeof opts.tools === "function" ? await opts.tools(mode) : opts.tools;
  const done = startRun(session.id, { tools, checkPermission: opts.checkPermission });
  return { sessionId: session.id, done };
}

export async function runDueJobs(opts: { tools: ToolSource; checkPermission?: PermissionCheck }): Promise<string[]> {
  const due = listDueJobs();
  const ranJobIds: string[] = [];
  for (const job of due) {
    const { done } = await runJob(job, opts);
    await done;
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
