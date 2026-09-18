import type { EventHandler } from "../types.ts";

// elapsedMs is computed server-side once, from real wall-clock timing, and stored on this
// durable event — never re-derived client-side from assistant.reasoning_delta timestamps,
// which are gone by the time a reload replays this event (see shared/src/events.ts).
export const assistantReasoning: EventHandler = (state, event) => {
  const p = event.payload;
  const elapsedMs = p.elapsedMs as number | undefined;
  state.out.push({
    role: "reasoning",
    text: p.text as string,
    seq: state.pendingReasoningSeq ?? event.seq,
    elapsedSeconds: elapsedMs !== undefined ? elapsedMs / 1000 : undefined,
  });
  state.pendingReasoning = "";
  state.pendingReasoningSeq = undefined;
};
