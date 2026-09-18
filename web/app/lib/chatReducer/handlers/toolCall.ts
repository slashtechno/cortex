import type { EventHandler } from "../types.ts";
import { flushDelta, flushReasoning } from "../flush.ts";

export const toolCall: EventHandler = (state, event, ctx) => {
  flushDelta(state, event.seq);
  flushReasoning(state, event.seq);
  const p = event.payload;
  state.toolIndexByCallId.set(p.callId as string, state.out.length);
  state.out.push({
    role: "tool",
    callId: p.callId as string,
    toolName: p.toolName as string,
    args: p.args,
    status: "running",
    seq: event.seq,
    retryTargetSeq: ctx.canEditOrRetry ? state.currentTurnAnchorSeq : undefined,
    onRetry: ctx.retryFrom,
  });
};
