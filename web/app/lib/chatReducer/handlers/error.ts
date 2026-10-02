import type { EventHandler } from "../types.ts";
import { flushPending, retryFields } from "../flush.ts";

// `retryable` decides whether the retry button shows: retrying won't fix a bad prompt or auth error.
export const error: EventHandler<"error"> = (state, event, ctx) => {
  flushPending(state, event.seq);
  state.out.push({
    role: "error",
    message: event.payload.message,
    retryable: event.payload.retryable,
    seq: event.seq,
    ...retryFields(state, ctx),
  });
};
