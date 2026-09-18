import type { EventHandler } from "../types.ts";
import { flushDelta, flushReasoning } from "../flush.ts";
import type { ArtifactBubble } from "../../../components/MessageBubble.tsx";

export const artifact: EventHandler = (state, event) => {
  state.filesRefreshKey++;
  flushDelta(state, event.seq);
  flushReasoning(state, event.seq);
  const p = event.payload;
  state.out.push({
    role: "artifact",
    kind: p.kind as ArtifactBubble["kind"],
    title: p.title as string | undefined,
    content: p.content as string | undefined,
    path: p.path as string | undefined,
    seq: event.seq,
  });
};
