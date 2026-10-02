import type { EventHandler } from "../types.ts";
import { pushDivider } from "../flush.ts";

// Names only, never the value.
export const secretLeakBlocked: EventHandler<"secret.leak_blocked"> = (state, event) =>
  pushDivider(state, event.seq, "Blocked a secret from being stored", event.payload.names.join(", "));
