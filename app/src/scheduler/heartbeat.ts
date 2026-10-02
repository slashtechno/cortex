// A session with heartbeat_enabled gets a "continue autonomously" turn on its own interval,
// inside its own event log. Enabled from the chat UI or the set_heartbeat tool.
import { getSession } from "../db/sessions.ts";
import { listHeartbeatDueSessions, markHeartbeatFired } from "../db/heartbeat.ts";
import { appendEvent } from "../db/events.ts";
import { startRun } from "../run/startRun.ts";
import { createRepeating, resolveTools, type SchedulerOpts } from "./interval.ts";

// Exported for the status-guard regression test.
export async function fireOneHeartbeat(sessionId: string, opts: SchedulerOpts) {
  const session = getSession(sessionId);
  if (!session) return;

  // A beat must not interrupt a pending approval or double-drive a running loop; the next tick retries.
  if (session.status === "RUNNING" || session.status === "WAITING_FOR_CONFIRMATION") return;

  markHeartbeatFired(sessionId);
  appendEvent(sessionId, {
    type: "user.message",
    text: "Continue autonomously on whatever you were doing, or check in on anything you're tracking.",
    source: "heartbeat",
  });
  const tools = await resolveTools(opts.tools);
  await startRun(sessionId, { tools, checkPermission: opts.checkPermission });
}

const beat = createRepeating((opts) => () => {
  for (const session of listHeartbeatDueSessions()) {
    fireOneHeartbeat(session.id, opts).catch((err) => console.error(`heartbeat error (session ${session.id}):`, err));
  }
});

export const startHeartbeat = beat.start;
export const stopHeartbeat = beat.stop;
export const restartHeartbeat = beat.restart;
