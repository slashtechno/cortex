import type { EventHandler } from "../types.ts";
import { flushDelta, flushReasoning } from "../flush.ts";

// Previously invisible. Fires when a run is stopped mid-turn (see run/loop.ts) — a fact about
// the session, rendered as a divider like history.compacted rather than as anyone's message.
export const sessionInterrupted: EventHandler = (state, event) => {
  flushDelta(state, event.seq);
  flushReasoning(state, event.seq);
  const p = event.payload;
  state.out.push({
    role: "divider",
    label: "Interrupted",
    detail: p.reason as string,
    seq: event.seq,
  });
};
