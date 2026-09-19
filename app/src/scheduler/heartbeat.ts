// Per-session heartbeat: a session with heartbeat_enabled=1 gets a "continue autonomously"
// turn injected on its own interval, staying in THAT session's event log — the agent wakes
// with full memory of what it was doing. Enable via the chat UI or set_heartbeat (tools/heartbeat.ts).
import { getSession, listHeartbeatDueSessions, markHeartbeatFired } from "../db/sessions.ts";
import { appendEvent } from "../db/events.ts";
import { startRun } from "../run/startRun.ts";
import type { ToolDef, PermissionCheck } from "../run/loop.ts";

type ToolSource = ToolDef[] | (() => Promise<ToolDef[]>);

// Exported for the status-guard regression test — not meant to be called directly otherwise.
export async function fireOneHeartbeat(sessionId: string, opts: { tools: ToolSource; checkPermission?: PermissionCheck }) {
  const session = getSession(sessionId);
  if (!session) return;

  // Status guard: a beat must never yank a session out of WAITING_FOR_CONFIRMATION (corrupts
  // a pending approval) or RUNNING (double-drives the loop). Skip silently; next tick retries.
  if (session.status === "RUNNING" || session.status === "WAITING_FOR_CONFIRMATION") return;

  // No event-count ceiling here — buildMessages() trims to context window on every call, so
  // an ever-beating session degrades to "sees less old history," not "silently refuses to fire."
  markHeartbeatFired(sessionId);
  appendEvent(sessionId, {
    type: "user.message",
    text: "Continue autonomously on whatever you were doing, or check in on anything you're tracking.",
    source: "heartbeat",
  });
  const tools = typeof opts.tools === "function" ? await opts.tools() : opts.tools;
  await startRun(sessionId, { tools, checkPermission: opts.checkPermission });
}

let tickHandle: ReturnType<typeof setInterval> | null = null;
let currentOpts: { tools: ToolSource; checkPermission?: PermissionCheck } | null = null;
let currentIntervalMs = 60_000;

export function startHeartbeat(opts: { tools: ToolSource; checkPermission?: PermissionCheck }, intervalMs = 60_000) {
  if (tickHandle) return;
  currentOpts = opts;
  currentIntervalMs = intervalMs;
  tickHandle = setInterval(() => {
    for (const session of listHeartbeatDueSessions()) {
      fireOneHeartbeat(session.id, opts).catch((err) => console.error(`heartbeat error (session ${session.id}):`, err));
    }
  }, intervalMs);
}

export function stopHeartbeat() {
  if (tickHandle) clearInterval(tickHandle);
  tickHandle = null;
}

// See tick.ts's restartSchedulerTick — same rationale, kept in lockstep since both share
// agent.loop_interval_seconds. No-ops if the heartbeat was never started.
export function restartHeartbeat(intervalMs?: number) {
  if (!currentOpts) return;
  const opts = currentOpts;
  stopHeartbeat();
  startHeartbeat(opts, intervalMs ?? currentIntervalMs);
}
