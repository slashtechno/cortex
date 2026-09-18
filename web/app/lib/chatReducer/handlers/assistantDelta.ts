import type { EventHandler } from "../types.ts";

export const assistantDelta: EventHandler = (state, event) => {
  state.pendingDeltaSeq ??= event.seq;
  state.pendingDelta += event.payload.text as string;
};
