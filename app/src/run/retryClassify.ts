import { APICallError, RetryError, type FinishReason } from "ai";

// Distinct from a network error so classifyRetryable can recognize a stalled stream without matching message text.
export class ModelTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelTimeoutError";
  }
}

export interface NoToolCallEnd {
  // The model chose to stop; the run is done.
  finished: boolean;
  // The end looks cut off; a bounded in-run retry may let the model continue.
  retry: boolean;
}

// Only "stop" is a legitimate finish for a text-only turn. "length", "other" or a missing finish
// chunk look cut off and get a bounded retry; content-filter/error never do.
export function classifyNoToolCallEnd(finishReason: FinishReason | undefined): NoToolCallEnd {
  if (finishReason === "stop") return { finished: true, retry: false };
  if (finishReason === "length" || finishReason === "other" || finishReason === undefined) {
    return { finished: false, retry: true };
  }
  return { finished: false, retry: false };
}

// A 404 from the provider's completions endpoint: the model id was retired or never valid.
export function isModelNotFoundError(err: unknown): boolean {
  return APICallError.isInstance(err) && err.statusCode === 404;
}

// RetryError with reason "maxRetriesExceeded" means every attempt hit a retryable error.
export function classifyRetryable(err: unknown): boolean | undefined {
  if (err instanceof ModelTimeoutError) return true;
  if (RetryError.isInstance(err)) return err.reason === "maxRetriesExceeded";
  if (APICallError.isInstance(err)) return err.isRetryable;
  return undefined;
}
