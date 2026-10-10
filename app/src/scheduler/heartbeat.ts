// A heartbeat is a job row aimed at one chat (db/heartbeat.ts): on its interval, tick.ts calls fireOneHeartbeat,
// which sends that chat a "continue autonomously" message. Enabled from the chat UI or the set_heartbeat tool.
// Failed runs are counted like a job's (outcome.ts).
import { getSession } from "../db/sessions.ts";
import { markHeartbeatFired, recordHeartbeatFailure, resetHeartbeatFailures, setHeartbeat } from "../db/heartbeat.ts";
import { notify } from "../notifications/notify.ts";
import { ConversationBusy } from "../runtime/port.ts";
import { getRuntime } from "../runtime/index.ts";
import { conversationOf, systemMessage } from "../sessions/service.ts";
import { clearUnattended, markUnattended } from "../sessions/unattended.ts";
import { MAX_CONSECUTIVE_FAILURES, awaitOutcome, type RunOutcome } from "./outcome.ts";

// A failed beat counts toward the limit; at it the heartbeat is turned off and the user is told. Exported for tests.
export function recordHeartbeatOutcome(sessionId: string, outcome: RunOutcome): void {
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

const HEARTBEAT_TEXT = "Continue autonomously on whatever you were doing, or check in on anything you're tracking.";

export async function fireOneHeartbeat(sessionId: string, tick = new Date()): Promise<void> {
  const session = getSession(sessionId);
  if (!session) return;
  // A beat must not interrupt a pending approval or a running turn; the next tick retries.
  if (session.status === "RUNNING" || session.status === "WAITING_FOR_CONFIRMATION") return;

  markHeartbeatFired(sessionId, tick);
  markUnattended(sessionId);
  try {
    // The request id is the tick, so a repeated tick never sends a second beat.
    await getRuntime().submit(conversationOf(sessionId), {
      text: systemMessage("heartbeat", HEARTBEAT_TEXT),
      requestId: `heartbeat:${sessionId}:${tick.toISOString()}`,
      whenBusy: "reject",
    });
    recordHeartbeatOutcome(sessionId, await awaitOutcome(sessionId));
  } catch (err) {
    if (!(err instanceof ConversationBusy)) throw err;
  } finally {
    clearUnattended(sessionId);
  }
}
