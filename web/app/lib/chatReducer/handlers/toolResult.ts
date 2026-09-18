import type { EventHandler } from "../types.ts";
import type { ToolBubble } from "../../../components/MessageBubble.tsx";

export const toolResult: EventHandler = (state, event) => {
  state.filesRefreshKey++;
  const p = event.payload;
  const idx = state.toolIndexByCallId.get(p.callId as string);
  if (idx === undefined) return;
  const existing = state.out[idx] as ToolBubble;
  state.out[idx] = { ...existing, result: p.result, isError: p.isError as boolean, status: "done" };
};
