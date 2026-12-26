// A model request, sent again by itself while the server is busy or out of reach.
import pRetry from "p-retry";
import { plainError } from "../net/errors.ts";
import { ServerError } from "../ports/model.ts";

export type RetryPolicy = { retries: number; minTimeout: number };
/** About four minutes in all, which outlasts a rate limit, a server restarting and a network coming back; then the run fails and shows Resume. */
export const RETRY: RetryPolicy = { retries: 7, minTimeout: 2_000 };

/** The code OpenAI-style servers send (`{ error: { code: "context_length_exceeded" } }`), on the error or the one it wraps. */
const errorCode = (e: unknown): string | null => {
  const d = (e as { data?: { error?: { code?: unknown } } })?.data;
  if (typeof d?.error?.code === "string") return d.error.code;
  return e instanceof Error && e.cause ? errorCode(e.cause) : null;
};

/** A model server's refusal of a request longer than its window: by code where the server sends one, else by its wording, which is all Ollama, llama.cpp and Anthropic give. */
export const isContextError = (e: unknown) =>
  errorCode(e) === "context_length_exceeded" ||
  /context[ _-]?(length|window|size)|maximum context|too many tokens|prompt is too long|exceeds? the (model'?s? )?(context|maximum)|input length/i.test(e instanceof Error ? e.message : String(e));

/** Whether the same request may work later: no answer or a broken one, a timeout, a rate limit or the server's own failure. */
const passing = (e: unknown) => e instanceof ServerError && !isContextError(e) && (!e.status || e.status === 408 || e.status === 429 || e.status >= 500);

/** Runs `request` until it works, waiting longer after each failure; `onWait` hears why and when the next try is. A request starts from nothing each time. */
export const retried = <T>(request: () => Promise<T>, o: RetryPolicy & { signal: AbortSignal; onWait: (w: { error: string; at: number }) => void }): Promise<T> =>
  pRetry(request, {
    retries: o.retries,
    minTimeout: o.minTimeout,
    signal: o.signal,
    // Asked only when another try is left.
    shouldRetry: ({ error, retryDelay }) => {
      if (!passing(error)) return false;
      o.onWait({ error: plainError(error), at: Date.now() + retryDelay });
      return true;
    },
  });
