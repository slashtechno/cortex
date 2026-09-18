import type { EventHandler } from "../types.ts";

// usage is the provider's own reported token count for the request that produced this message
// (see shared/src/events.ts) — surfaced on the bubble so a turn's cost is visible without
// opening the Trace view, not just accumulated into the composer's context-window ring.
export const assistantMessage: EventHandler = (state, event, ctx) => {
  state.pendingDelta = "";
  state.pendingDeltaSeq = undefined;
  const p = event.payload;
  const usage = p.usage as { inputTokens?: number; outputTokens?: number; totalTokens?: number } | undefined;
  state.out.push({
    role: "assistant",
    text: p.text as string,
    seq: event.seq,
    retryTargetSeq: ctx.canEditOrRetry ? state.currentTurnAnchorSeq : undefined,
    onRetry: ctx.retryFrom,
    usage,
  });
};
