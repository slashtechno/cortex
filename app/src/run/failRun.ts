import { appendEvent } from "../db/events.ts";
import { setStatus } from "../db/sessions.ts";
import { destroySandboxUnlessPinned } from "../sandbox/manager.ts";

// Tears down the session's sandbox at a run-lifecycle transition without blocking or throwing.
export function releaseSandbox(sessionId: string, reason: string): void {
  void destroySandboxUnlessPinned(sessionId, reason).catch((err) =>
    console.error(`Session ${sessionId}: failed to tear down sandbox on ${reason}:`, err)
  );
}

// Entered fire-and-forget from runLoop and decideApproval, so it must not throw. The event and the
// status flip are separate guarded writes: a failed event insert must not keep the session RUNNING.
// The error a person pressing Stop leaves behind; the scheduler does not count it as a failure.
export const USER_STOPPED = "User stopped";

export function failRun(sessionId: string, message: string, retryable?: boolean): void {
  try {
    appendEvent(sessionId, { type: "error", message, retryable });
  } catch (err) {
    console.error(`Session ${sessionId}: failed to record run failure ("${message}"):`, err);
  }
  try {
    setStatus(sessionId, "ERROR");
  } catch (err) {
    console.error(`Session ${sessionId}: failed to set status ERROR after run failure ("${message}"):`, err);
  }
  releaseSandbox(sessionId, "ERROR");
}
