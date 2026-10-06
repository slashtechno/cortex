// How a finished scheduled or heartbeat run ended; shared so both apply the same failure policy.
import { getSession } from "../db/sessions.ts";
import { getSnapshot } from "../db/events.ts";
import { USER_STOPPED } from "../run/failRun.ts";

// A run that fails this many times in a row is switched off, so a broken task cannot fire forever.
export const MAX_CONSECUTIVE_FAILURES = 10;

export type RunOutcome =
  | { kind: "pending" }
  | { kind: "finished" }
  // A person pressing Stop is neither a failure nor news.
  | { kind: "stopped" }
  | { kind: "failed"; message?: string; retryable: boolean };

export function runOutcome(sessionId: string): RunOutcome {
  const status = getSession(sessionId)?.status;
  if (status === "FINISHED") return { kind: "finished" };
  if (status !== "ERROR") return { kind: "pending" };
  const lastError = getSnapshot(sessionId)
    .filter((e) => e.payload.type === "error")
    .at(-1);
  const failure = lastError?.payload.type === "error" ? lastError.payload : undefined;
  if (failure?.message === USER_STOPPED) return { kind: "stopped" };
  return { kind: "failed", message: failure?.message, retryable: !!failure?.retryable };
}
