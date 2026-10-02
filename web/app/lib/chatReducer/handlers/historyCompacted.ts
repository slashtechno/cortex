import type { EventHandler } from "../types.ts";
import { pushDivider } from "../flush.ts";

export const historyCompacted: EventHandler<"history.compacted"> = (state, event) =>
  pushDivider(state, event.seq, "History compacted", event.payload.summary);
