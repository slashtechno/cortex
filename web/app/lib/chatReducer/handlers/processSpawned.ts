import type { EventHandler } from "../types.ts";
import { flushDelta, flushReasoning } from "../flush.ts";

// Previously invisible — a background shell process (tools/processes.ts) could be running with
// no trace in the transcript at all.
export const processSpawned: EventHandler = (state, event) => {
  flushDelta(state, event.seq);
  flushReasoning(state, event.seq);
  const p = event.payload;
  state.out.push({
    role: "divider",
    label: "Started background process",
    detail: p.command as string,
    seq: event.seq,
  });
};
