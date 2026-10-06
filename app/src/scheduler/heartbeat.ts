// A session with heartbeat_enabled gets a "continue autonomously" turn on its own interval,
// inside its own event log. Enabled from the chat UI or the set_heartbeat tool. Failed runs are
// counted like a job's (outcome.ts).
import { getSession } from "../db/sessions.ts";
import {
  listHeartbeatDueSessions,
  markHeartbeatFired,
  recordHeartbeatFailure,
  resetHeartbeatFailures,
  setHeartbeat,
} from "../db/heartbeat.ts";
import { appendEvent } from "../db/events.ts";
import { startRun } from "../run/startRun.ts";
import { notify } from "../notifications/notify.ts";
import { MAX_CONSECUTIVE_FAILURES, runOutcome } from "./outcome.ts";
import { createRepeating, resolveTools, type SchedulerOpts } from "./interval.ts";

// A failed beat counts toward the limit; at it the heartbeat is turned off and the user is told. Exported for tests.
export function recordHeartbeatOutcome(sessionId: string): void {
  const outcome = runOutcome(sessionId);
  if (outcome.kind === "finished") return resetHeartbeatFailures(sessionId);
  if (outcome.kind !== "failed") return;
  const failures = recordHeartbeatFailure(sessionId);
  if (failures < MAX_CONSECUTIVE_FAILURES) return;
  setHeartbeat(sessionId, { enabled: false });
  void notify({
    title: "Heartbeat turned off",
    message: `The heartbeat failed ${failures} runs in a row and was turned off. Last error: ${outcome.message ?? "unknown"}`,
    sessionId,
  });
}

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
  recordHeartbeatOutcome(sessionId);
}

const beat = createRepeating((opts) => () => {
  for (const session of listHeartbeatDueSessions()) {
    fireOneHeartbeat(session.id, opts).catch((err) => console.error(`heartbeat error (session ${session.id}):`, err));
  }
});

export const startHeartbeat = beat.start;
export const stopHeartbeat = beat.stop;
