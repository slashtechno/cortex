import type { EventHandler } from "../types.ts";
import type { ToolBubble } from "../bubbles.ts";

// The decision is a fact about its tool call, so it attaches to that bubble.
export const approvalDecided: EventHandler<"approval.decided"> = (state, event) => {
  const p = event.payload;
  const idx = state.toolIndexByCallId.get(p.callId);
  if (idx === undefined) return;
  const existing = state.out[idx] as ToolBubble;
  state.out[idx] = { ...existing, approvalDecision: p.approved ? "approved" : "denied" };
};
