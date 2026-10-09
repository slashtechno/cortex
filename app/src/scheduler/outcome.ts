// How a finished scheduled or heartbeat run ended; shared so both apply the same failure policy.
import { getRuntime } from "../runtime/index.ts";
import { STOPPED_NOTE, conversationOf } from "../sessions/service.ts";

// A run that fails this many times in a row is switched off, so a broken task cannot fire forever.
export const MAX_CONSECUTIVE_FAILURES = 10;

export type RunOutcome =
  | { kind: "pending" }
  | { kind: "finished" }
  // A person pressing Stop is neither a failure nor news.
  | { kind: "stopped" }
  | { kind: "failed"; message?: string; retryable: boolean };

// Errors that retrying later cannot fix.
const PERMANENT = /unauthori|forbidden|invalid api key|\b40[0134]\b|unknown provider|not found|no such model/i;

export async function runOutcome(sessionId: string): Promise<RunOutcome> {
  const view = await getRuntime().view(conversationOf(sessionId));
  if (view.status === "FINISHED") {
    const last = view.items.at(-1);
    return last?.kind === "note" && last.text === STOPPED_NOTE ? { kind: "stopped" } : { kind: "finished" };
  }
  if (view.status !== "ERROR") return { kind: "pending" };
  return { kind: "failed", message: view.error, retryable: !PERMANENT.test(view.error ?? "") };
}

// Resolves once the chat has stopped working. Polls the runtime's own view, which is cheap for an active chat.
export async function awaitOutcome(sessionId: string, pollMs = 2000): Promise<RunOutcome> {
  while (true) {
    const view = await getRuntime().view(conversationOf(sessionId));
    if (view.status !== "RUNNING") return runOutcome(sessionId);
    await new Promise((r) => setTimeout(r, pollMs));
  }
}
