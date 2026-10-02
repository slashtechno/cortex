import type { EventHandler } from "../types.ts";
import { pushDivider } from "../flush.ts";

export const processSpawned: EventHandler<"process.spawned"> = (state, event) =>
  pushDivider(state, event.seq, "Started background process", event.payload.command);
