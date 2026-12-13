// Ports a task's servers listen on, as the box reports them.
import type { ListenerSummary } from "@cortex/shared";

/** A port bound to loopback only, which nothing outside the box can open. */
export const loopback = (l: Pick<ListenerSummary, "address">) => l.address.startsWith("127.") || l.address === "[::1]";

/** One listener per port: a dual-stack server listens on 0.0.0.0 and [::] alike, and the one that can be opened is kept. */
export function byPort(listeners: ListenerSummary[]): ListenerSummary[] {
  const out = new Map<number, ListenerSummary>();
  for (const l of listeners) {
    const kept = out.get(l.port);
    if (!kept || (loopback(kept) && !loopback(l))) out.set(l.port, l);
  }
  return [...out.values()];
}
