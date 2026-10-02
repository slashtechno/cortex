import type { EventHandler } from "../types.ts";

export const assistantDelta: EventHandler<"assistant.delta"> = (state, event) => {
  state.pendingDeltaSeq ??= event.seq;
  state.pendingDelta += event.payload.text;
};
