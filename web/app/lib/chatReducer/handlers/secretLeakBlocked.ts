import type { EventHandler } from "../types.ts";
import { flushDelta, flushReasoning } from "../flush.ts";

// Fires when db/events.ts's appendEvent redacted a vault value out of a durable payload before
// storing it — a fact worth surfacing in scrollback (unlike secret.used below), since it means a
// tool result or model output tried to leak a secret and didn't. Names only, never the value.
export const secretLeakBlocked: EventHandler = (state, event) => {
  flushDelta(state, event.seq);
  flushReasoning(state, event.seq);
  const p = event.payload;
  state.out.push({
    role: "divider",
    label: "Blocked a secret from being stored",
    detail: (p.names as string[]).join(", "),
    seq: event.seq,
  });
};
