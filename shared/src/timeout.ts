// Telling a timeout from other failures by the signal, since adapters rewrap the error that reports it.

/** Whether `signal` ended by its own deadline (AbortSignal.timeout, also through AbortSignal.any). */
export const timedOut = (signal: AbortSignal) => signal.aborted && signal.reason instanceof Error && signal.reason.name === "TimeoutError";

/** What a timed-out request to `where` says. */
export const noAnswer = (where: string, ms: number) => `No answer from ${where} in ${ms / 1000} s.`;
