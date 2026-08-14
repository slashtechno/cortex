import { appendEvent } from "../db/events.ts";
import { setStatus } from "../db/sessions.ts";

// Shared by runLoop and decideApproval: both are entered via a fire-and-
// forget call (startRun/decideApproval's callers only `.catch(err =>
// console.error(...))`), so an exception that escapes either one is only
// ever logged server-side — the session itself is left stuck at whatever
// status it was in, with no error event and no status change ever reaching
// the client via SSE. Recording why it failed is itself a DB write, and a
// run/approval only fails this way in the first place because *something*
// went wrong — occasionally the DB itself (see
// claude-plans/sqlite-corruption-incident-research.md) — so that write is
// guarded too: it can't make the failure durable if the DB is genuinely
// broken, but it guarantees the failure is at least visible in the logs
// instead of a second uncaught throw silently replacing the first.
export function failRun(sessionId: string, message: string): void {
  try {
    appendEvent(sessionId, { type: "error", message });
    setStatus(sessionId, "ERROR");
  } catch (err) {
    console.error(
      `Session ${sessionId}: failed to record run failure ("${message}") — the DB write itself failed:`,
      err
    );
  }
}
