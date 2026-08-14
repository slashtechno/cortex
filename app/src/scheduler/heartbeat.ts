// Per-session heartbeat: a session with heartbeat_enabled=1 gets a
// "continue autonomously" turn injected on its own interval, staying in
// THAT session's event log — the agent wakes with full memory of what it
// was doing, unlike the old design (a single global data/HEARTBEAT.md
// spawning a fresh, disconnected session every beat, which is a strictly
// weaker version of a scheduled job — see tools/scheduleTask.ts for that
// primitive done properly). Enable it either from the chat UI or by calling
// the set_heartbeat tool (tools/heartbeat.ts) mid-conversation.
import { getSession, listHeartbeatDueSessions, markHeartbeatFired } from "../db/sessions.ts";
import { appendEvent } from "../db/events.ts";
import { startRun } from "../run/startRun.ts";
import type { ToolDef, PermissionCheck } from "../run/loop.ts";

type ToolSource = ToolDef[] | ((mode: "basic" | "ask" | "dangerous") => Promise<ToolDef[]>);

// Exported for the status-guard regression test (app/test/heartbeat.test.ts)
// — not meant to be called directly outside startHeartbeat's tick.
export async function fireOneHeartbeat(sessionId: string, opts: { tools: ToolSource; checkPermission?: PermissionCheck }) {
  const session = getSession(sessionId);
  if (!session) return;

  // Status guard: a beat firing from a timer must never yank a session out
  // of WAITING_FOR_CONFIRMATION (would corrupt a pending approval — the
  // exact interrupt-race class this whole event-sourced rewrite exists to
  // kill) or RUNNING (would double-drive the loop). Skip silently; the next
  // tick tries again.
  if (session.status === "RUNNING" || session.status === "WAITING_FOR_CONFIRMATION") return;

  // No event-count ceiling here — run/messages.ts's buildMessages() now
  // trims to the model's actual detected context window on every call, so
  // an ever-beating session degrades to "sees less old history," not
  // "silently refuses to fire."
  markHeartbeatFired(sessionId);
  appendEvent(sessionId, {
    type: "user.message",
    text: "[heartbeat] Continue autonomously on whatever you were doing, or check in on anything you're tracking.",
  });
  const tools = typeof opts.tools === "function" ? await opts.tools(session.mode) : opts.tools;
  await startRun(sessionId, { tools, checkPermission: opts.checkPermission });
}

let tickHandle: ReturnType<typeof setInterval> | null = null;

export function startHeartbeat(opts: { tools: ToolSource; checkPermission?: PermissionCheck }, intervalMs = 60_000) {
  if (tickHandle) return;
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
