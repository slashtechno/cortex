import type { EventHandler } from "../types.ts";

export const assistantReasoningDelta: EventHandler = (state, event) => {
  state.pendingReasoningSeq ??= event.seq;
  state.pendingReasoning += event.payload.text as string;
};
