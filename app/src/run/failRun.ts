import { appendEvent } from "../db/events.ts";
import { setStatus } from "../db/sessions.ts";
import { destroySandboxUnlessPinned } from "../sandbox/manager.ts";

// Shared by runLoop and decideApproval, both entered fire-and-forget, so an
// escaping exception would otherwise leave the session stuck with no error event
// or status change ever reaching the client. Recording the failure is itself a
// guarded write since the underlying failure is sometimes the DB itself.
export function failRun(sessionId: string, message: string, retryable?: boolean): void {
  try {
    appendEvent(sessionId, { type: "error", message, retryable });
    setStatus(sessionId, "ERROR");
    void destroySandboxUnlessPinned(sessionId, "ERROR").catch((err) =>
      console.error(`Session ${sessionId}: failed to tear down sandbox on ERROR:`, err)
    );
  } catch (err) {
    console.error(
      `Session ${sessionId}: failed to record run failure ("${message}") — the DB write itself failed:`,
      err
    );
  }
}
