// Follows one chat's view over server-sent events. Every event carries the tail of the item list that changed,
// so applying them in order rebuilds the same ChatView a reload would fetch.
import { applyPatch, type ChatView, type ChatViewPatch } from "@cortex/shared";

/** Delay before reconnect attempt `attempt` (0-based): 0.5 s doubling to 8 s. */
export function defaultBackoffMs(attempt: number): number {
  return Math.min(500 * 2 ** attempt, 8000);
}

export interface EventSourceLike {
  onopen: ((e: unknown) => void) | null;
  onerror: ((e: unknown) => void) | null;
  addEventListener(type: string, listener: (e: { data: string }) => void): void;
  close(): void;
}

export interface FollowOptions {
  open?: (url: string) => EventSourceLike;
  backoff?: (attempt: number) => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export function followChatView(
  url: string,
  handlers: { onView(view: ChatView): void; onConnection(connected: boolean): void },
  opts: FollowOptions = {}
): () => void {
  const open = opts.open ?? ((u) => new EventSource(u, { withCredentials: true }) as unknown as EventSourceLike);
  const backoff = opts.backoff ?? defaultBackoffMs;
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));

  let current: ChatView | null = null;
  let source: EventSourceLike | null = null;
  let timer: unknown;
  let attempt = 0;
  let closed = false;

  function connect() {
    if (closed) return;
    const es = open(url);
    source = es;
    es.onopen = () => {
      attempt = 0;
      handlers.onConnection(true);
    };
    es.addEventListener("view", (e) => {
      try {
        current = applyPatch(current, JSON.parse(e.data) as ChatViewPatch);
        handlers.onView(current);
      } catch {
        // A malformed event is skipped; the next patch or the reconnect's full view repairs the state.
      }
    });
    es.onerror = () => {
      es.close();
      if (closed || source !== es) return;
      handlers.onConnection(false);
      timer = setTimer(connect, backoff(attempt++));
    };
  }

  connect();
  return () => {
    closed = true;
    if (timer !== undefined) clearTimer(timer);
    source?.close();
  };
}
