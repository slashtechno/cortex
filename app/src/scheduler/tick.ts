import { createSession } from "../db/sessions.ts";
import { appendEvent } from "../db/events.ts";
import { startRun } from "../run/startRun.ts";
import { loadConfig } from "../config/load.ts";
import { listDueJobs, markRun, type Job } from "./jobs.ts";
import type { ToolDef, PermissionCheck } from "../run/loop.ts";

// Fires the SAME startRun() chat uses, tagged trigger:"scheduled" — one run
// shape, not a separate scheduled-run code path (named DRY requirement).
async function runJob(job: Job, opts: { tools: ToolDef[]; checkPermission?: PermissionCheck }) {
  const cfg = await loadConfig();
  const provider = job.provider ?? cfg.model?.provider ?? "ollama-cloud";
  const model = job.model ?? cfg.model?.name ?? "deepseek-v4-flash";
  const mode = cfg.auth?.default_mode ?? "basic";

  const session = createSession({ provider, model, mode, trigger: "scheduled", title: job.name });
  appendEvent(session.id, { type: "user.message", text: job.goal });
  markRun(job.id);
  await startRun(session.id, opts);
}

export async function runDueJobs(opts: { tools: ToolDef[]; checkPermission?: PermissionCheck }): Promise<string[]> {
  const due = listDueJobs();
  const ranSessionIds: string[] = [];
  for (const job of due) {
    await runJob(job, opts);
    ranSessionIds.push(job.id);
  }
  return ranSessionIds;
}

let tickHandle: ReturnType<typeof setInterval> | null = null;

export function startSchedulerTick(opts: { tools: ToolDef[]; checkPermission?: PermissionCheck }, intervalMs = 30_000) {
  if (tickHandle) return;
  tickHandle = setInterval(() => {
    runDueJobs(opts).catch((err) => console.error("scheduler tick error:", err));
  }, intervalMs);
}

export function stopSchedulerTick() {
  if (tickHandle) clearInterval(tickHandle);
  tickHandle = null;
}
