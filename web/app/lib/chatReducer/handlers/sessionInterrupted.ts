import type { EventHandler } from "../types.ts";
import { pushDivider } from "../flush.ts";

export const sessionInterrupted: EventHandler<"session.interrupted"> = (state, event) =>
  pushDivider(state, event.seq, "Interrupted", event.payload.reason);
