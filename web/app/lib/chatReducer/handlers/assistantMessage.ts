import type { EventHandler } from "../types.ts";
import { retryFields } from "../flush.ts";

export const assistantMessage: EventHandler<"assistant.message"> = (state, event, ctx) => {
  state.pendingDelta = "";
  state.pendingDeltaSeq = undefined;
  state.out.push({
    role: "assistant",
    text: event.payload.text,
    seq: event.seq,
    usage: event.payload.usage,
    ...retryFields(state, ctx),
  });
};
