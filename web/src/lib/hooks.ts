// React bindings over the framework-free client and stream.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { Resource } from "@cortex/shared";
import { IDLE, openStream, type StreamState } from "./stream.ts";
import { api } from "./api.ts";
import { TOUCHES } from "./queries.ts";

const timers = new Map<string, ReturnType<typeof setTimeout>>();

// A streaming run changes its task many times a second; refetch each list at most every 300 ms.
function invalidate(qc: QueryClient, resource: Resource | "*") {
  // "*": the stream came back after a gap, so every list on screen may be stale.
  if (resource === "*") return void qc.invalidateQueries();
  for (const key of TOUCHES[resource]) {
    if (timers.has(key)) continue;
    timers.set(
      key,
      setTimeout(() => (timers.delete(key), void qc.invalidateQueries({ queryKey: [key] })), 300),
    );
  }
}

/** The open task's live view; list queries are invalidated by the same connection. `loadEarlier` resolves to whether a page joined the items. */
export function useLive(taskId: string | null): StreamState & { loadEarlier: () => Promise<boolean> } {
  const qc = useQueryClient();
  const [held, setHeld] = useState<{ taskId: string | null; state: StreamState }>({ taskId, state: IDLE });
  // The first render after a navigation still holds the last task's view; it is never shown under another task.
  const state = held.taskId === taskId ? held.state : { ...IDLE, dropped: held.state.dropped };
  const stream = useRef<ReturnType<typeof openStream> | null>(null);
  // One page at a time: a second ask while one is in flight shares it rather than fetching the same page again.
  const paging = useRef<Promise<boolean> | null>(null);
  const connected = useRef(false);
  useEffect(() => {
    const s = openStream({
      taskId,
      before: connected.current,
      onView: (next) => {
        connected.current ||= next.connected;
        setHeld({ taskId, state: next });
      },
      onChanged: (resource) => invalidate(qc, resource),
      onDrop: () =>
        void api.auth().then(
          (a) => !a.signedIn && qc.setQueryData(["auth"], a),
          () => {},
        ),
    });
    stream.current = s;
    paging.current = null;
    return () => s.close();
  }, [taskId, qc]);
  const loadEarlier = useCallback(() => {
    const first = state.view?.items[0];
    const epoch = state.view?.epoch;
    // The page belongs to the stream and the log that asked for it; one closed or rewritten since then drops it.
    const asked = stream.current;
    if (!taskId || !first || epoch === undefined || !state.view?.earlier || !asked) return Promise.resolve(false);
    if (paging.current) return paging.current;
    const page = api.itemsBefore(taskId, first.seq).then((p) => asked.prepend(p, epoch));
    paging.current = page;
    void page.finally(() => paging.current === page && (paging.current = null)).catch(() => {});
    return page;
  }, [taskId, state.view]);
  return { ...state, loadEarlier };
}

/** How long typing pauses before a search or a preview asks the server. */
const TYPING_MS = 300;

/** `value` once it has stayed the same for `ms`; compared by its JSON, so an object rebuilt each render still settles. */
export function useDebounced<T>(value: T, ms = TYPING_MS): T {
  const [settled, setSettled] = useState(value);
  const key = JSON.stringify(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [key, ms]);
  return settled;
}

/** Whether a media query matches now, kept current. */
export function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (changed: () => void) => {
      const m = matchMedia(query);
      m.addEventListener("change", changed);
      return () => m.removeEventListener("change", changed);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => matchMedia(query).matches);
}

/** The time now, renewed every second while `live`, for a running line's elapsed time. */
export function useNow(live: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!live) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [live]);
  return now;
}
