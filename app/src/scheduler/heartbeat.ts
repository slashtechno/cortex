import { readFile } from "node:fs/promises";
import { createSession } from "../db/sessions.ts";
import { appendEvent } from "../db/events.ts";
import { startRun } from "../run/startRun.ts";
import { loadConfig } from "../config/load.ts";
import type { ToolDef, PermissionCheck } from "../run/loop.ts";

const HEARTBEAT_MD_PATH = process.env.CORTEX_HEARTBEAT_MD_PATH ?? "data/HEARTBEAT.md";

// Same startRun() as chat/scheduled, tagged trigger:"heartbeat" — an
// isolated autonomous session fired on a plain interval (not a cron table
// entry; config-driven, same shape as the old system's [heartbeat] block).
async function fireHeartbeat(opts: { tools: ToolDef[]; checkPermission?: PermissionCheck }) {
  let goal: string;
  try {
    goal = (await readFile(HEARTBEAT_MD_PATH, "utf-8")).trim();
  } catch {
    return; // no HEARTBEAT.md — nothing to do this tick, not an error
  }
  if (!goal) return;

  const cfg = await loadConfig();
  const provider = cfg.model?.provider ?? "ollama-cloud";
  const model = cfg.model?.name ?? "deepseek-v4-flash";
  const mode = cfg.auth?.default_mode ?? "basic";

  const session = createSession({ provider, model, mode, trigger: "heartbeat", title: "Heartbeat" });
  appendEvent(session.id, { type: "user.message", text: goal });
  await startRun(session.id, opts);
}

let heartbeatHandle: ReturnType<typeof setInterval> | null = null;

export async function startHeartbeat(opts: { tools: ToolDef[]; checkPermission?: PermissionCheck }) {
  if (heartbeatHandle) return;
  const cfg = await loadConfig();
  const hb = (cfg as any).heartbeat ?? {};
  if (!hb.enabled) return;
  const intervalMs = (hb.interval_minutes ?? 30) * 60_000;
  heartbeatHandle = setInterval(() => {
    fireHeartbeat(opts).catch((err) => console.error("heartbeat error:", err));
  }, intervalMs);
}

export function stopHeartbeat() {
  if (heartbeatHandle) clearInterval(heartbeatHandle);
  heartbeatHandle = null;
}
