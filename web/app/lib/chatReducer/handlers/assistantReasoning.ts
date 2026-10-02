import type { EventHandler } from "../types.ts";

// elapsedMs is stored on the durable event and never derived from delta timestamps, which are
// gone after a reload.
export const assistantReasoning: EventHandler<"assistant.reasoning"> = (state, event) => {
  const { text, elapsedMs } = event.payload;
  state.out.push({
    role: "reasoning",
    text,
    seq: state.pendingReasoningSeq ?? event.seq,
    elapsedSeconds: elapsedMs !== undefined ? elapsedMs / 1000 : undefined,
  });
  state.pendingReasoning = "";
  state.pendingReasoningSeq = undefined;
};
