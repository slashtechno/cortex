import type { EventHandler } from "../types.ts";
import { flushDelta, flushReasoning } from "../flush.ts";

// Previously invisible — a manual compaction (routes/chat.ts's POST /sessions/:id/compact)
// changes what buildMessages() sends the model but left no trace in the transcript, so
// scrollback silently disagreed with what the model actually saw. Renders as a divider, not a
// message, since it's a fact about the log, not something anyone said.
export const historyCompacted: EventHandler = (state, event) => {
  flushDelta(state, event.seq);
  flushReasoning(state, event.seq);
  const p = event.payload;
  state.out.push({
    role: "divider",
    label: "History compacted",
    detail: p.summary as string,
    seq: event.seq,
  });
};
