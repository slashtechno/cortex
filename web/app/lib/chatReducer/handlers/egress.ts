import type { EventHandler } from "../types.ts";
import type { EgressBubbleData } from "../bubbles.ts";

export const egressDenied: EventHandler<"egress.denied"> = (state, event) => {
  const { host, port } = event.payload;
  state.egressIndexByHost.set(host, state.out.length);
  state.out.push({ role: "egress", host, port, seq: event.seq });
};

// The answer is a fact about its request, so it attaches to that card.
export const egressDecided: EventHandler<"egress.decided"> = (state, event) => {
  const idx = state.egressIndexByHost.get(event.payload.host);
  if (idx === undefined) return;
  state.out[idx] = { ...(state.out[idx] as EgressBubbleData), decision: event.payload.decision };
};
