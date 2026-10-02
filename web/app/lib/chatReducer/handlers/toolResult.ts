import type { EventHandler } from "../types.ts";
import type { ToolBubble } from "../bubbles.ts";

export const toolResult: EventHandler<"tool.result"> = (state, event) => {
  state.filesRefreshKey++;
  const p = event.payload;
  const idx = state.toolIndexByCallId.get(p.callId);
  if (idx === undefined) return;
  const existing = state.out[idx] as ToolBubble;
  state.out[idx] = { ...existing, result: p.result, isError: p.isError, status: "done" };
};
