import type { EventHandler } from "../types.ts";
import { flushPending } from "../flush.ts";

export const artifact: EventHandler<"artifact"> = (state, event) => {
  state.filesRefreshKey++;
  flushPending(state, event.seq);
  const p = event.payload;
  state.out.push({ role: "artifact", kind: p.kind, title: p.title, content: p.content, path: p.path, seq: event.seq });
};
