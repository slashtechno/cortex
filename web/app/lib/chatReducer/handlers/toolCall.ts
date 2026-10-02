import type { EventHandler } from "../types.ts";
import { flushPending, retryFields } from "../flush.ts";

export const toolCall: EventHandler<"tool.call"> = (state, event, ctx) => {
  flushPending(state, event.seq);
  const p = event.payload;
  state.toolIndexByCallId.set(p.callId, state.out.length);
  state.out.push({
    role: "tool",
    callId: p.callId,
    toolName: p.toolName,
    args: p.args,
    status: "running",
    seq: event.seq,
    ...retryFields(state, ctx),
  });
};
