// The tab's one live connection, folded with the shared reducer. Framework-free.
import { prependItems, reduce, withDelta, type ItemsPage, type StreamFrame, type TaskView } from "@cortex/shared";
import { checkBuild } from "./build.ts";

export type StreamState = { view: TaskView | null; connected: boolean };

const MAX_BACKOFF = 10_000;
// The server pings every 15 s; silence past this means a half-open connection (a proxy, NAT or sleep).
const SILENCE_LIMIT = 35_000;
// A glance at another tab keeps the stream; longer away, the task is off screen.
const HIDDEN_LIMIT = 15_000;

/** `prepend` puts a "Load earlier" page in front of the held items, and says whether it did. */
export function openStream(o: { taskId: string | null; onView: (s: StreamState) => void; onChanged: (resource: string, id: string) => void; onDrop?: () => void }): {
  close: () => void;
  prepend: (page: ItemsPage, epoch: number) => boolean;
} {
  let state: StreamState = { view: null, connected: false };
  let closed = false;
  // A closed stream says nothing more: its task is no longer the one on screen.
  const emit = (next: StreamState) => closed || o.onView((state = next));
  const url = o.taskId ? `/api/stream?task=${encodeURIComponent(o.taskId)}` : "/api/stream";
  let es: EventSource | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let backoff = 500;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  const heard = () => {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => {
      emit({ ...state, connected: false });
      connect();
    }, SILENCE_LIMIT);
  };

  let opened = false;
  function connect() {
    clearTimeout(timer);
    es?.close();
    es = new EventSource(url);
    heard();
    es.addEventListener("ping", heard);
    es.onopen = () => {
      backoff = 500;
      emit({ ...state, connected: true });
      // A reconnect may follow a deploy, and anything may have changed while the link was down.
      void checkBuild();
      o.onChanged(opened ? "*" : "task", "*");
      opened = true;
    };
    // EventSource gives up for good on an HTTP error (a proxy's 502 while core restarts), so reconnecting is ours.
    es.onerror = () => {
      emit({ ...state, connected: false });
      // EventSource cannot see a 401; the caller checks whether the session ended.
      o.onDrop?.();
      if (es?.readyState === EventSource.CLOSED && !closed) {
        timer = setTimeout(connect, backoff);
        backoff = Math.min(backoff * 2, MAX_BACKOFF);
      }
    };
    es.onmessage = (m) => {
      heard();
      const f = JSON.parse(m.data) as StreamFrame;
      if (f.type === "changed") return o.onChanged(f.resource, f.id);
      if (f.type === "snapshot") return emit({ view: keepEarlier(state.view, f.view), connected: true });
      if (!state.view) return;
      // An event from another epoch means the log was rewritten; the server's fresh snapshot follows.
      if (f.type === "event") {
        if (f.epoch === state.view.epoch) emit({ ...state, view: reduce(state.view, f.event) });
      } else emit({ ...state, view: withDelta(state.view, f.delta) });
    };
  }

  // A tab hidden a while lets go of the stream, so its task counts as off screen and a finished run notifies; showing it reconnects and refreshes.
  let away: ReturnType<typeof setTimeout> | undefined;
  const leave = () => {
    clearTimeout(timer);
    clearTimeout(watchdog);
    es?.close();
    emit({ ...state, connected: false });
  };
  // After sleep or a dropped network, reconnect at once instead of waiting out the backoff.
  const wake = () => {
    clearTimeout(away);
    if (document.visibilityState === "hidden") {
      away = setTimeout(leave, HIDDEN_LIMIT);
      return;
    }
    if (!state.connected) {
      backoff = 500;
      connect();
    }
  };
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("online", wake);
  connect();

  const close = () => {
    closed = true;
    clearTimeout(away);
    clearTimeout(timer);
    clearTimeout(watchdog);
    es?.close();
    document.removeEventListener("visibilitychange", wake);
    window.removeEventListener("online", wake);
  };
  const prepend = (page: ItemsPage, epoch: number) => {
    const first = state.view?.items[0];
    // A page fetched before edit-and-retry rewrote the log belongs to the old one; the snapshot that follows holds the new.
    if (closed || !state.view || state.view.epoch !== epoch || (first && page.items.some((i) => i.seq >= first.seq))) return false;
    emit({ ...state, view: prependItems(state.view, page) });
    return true;
  };
  return { close, prepend };
}

/** A reconnect's windowed snapshot keeps the earlier pages already loaded, so the thread does not jump. */
function keepEarlier(old: TaskView | null, next: TaskView): TaskView {
  if (!old || old.epoch !== next.epoch || !next.earlier || !next.items[0]) return next;
  const before = old.items.filter((i) => i.seq < next.items[0]!.seq);
  return before.length ? prependItems(next, { items: before, earlier: old.earlier }) : next;
}
