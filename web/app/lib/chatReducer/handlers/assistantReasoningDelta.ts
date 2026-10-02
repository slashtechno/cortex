import type { EventHandler } from "../types.ts";

export const assistantReasoningDelta: EventHandler<"assistant.reasoning_delta"> = (state, event) => {
  state.pendingReasoningSeq ??= event.seq;
  state.pendingReasoning += event.payload.text;
};
