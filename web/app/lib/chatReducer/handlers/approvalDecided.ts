import type { EventHandler } from "../types.ts";
import type { ToolBubble } from "../../../components/MessageBubble.tsx";

// Previously invisible (TEMP_REFACTOR_DUMP.md section 8: "you see the call and the result,
// never the decision"). Attaches to the tool-call bubble sharing this callId rather than
// pushing a separate bubble — the decision is a fact about that call, not a new message.
export const approvalDecided: EventHandler = (state, event) => {
  const p = event.payload;
  const idx = state.toolIndexByCallId.get(p.callId as string);
  if (idx === undefined) return;
  const existing = state.out[idx] as ToolBubble;
  state.out[idx] = { ...existing, approvalDecision: p.approved ? "approved" : "denied" };
};
