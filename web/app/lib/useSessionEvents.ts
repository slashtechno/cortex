import { useEffect, useRef, useState } from "react";

// Same relative-by-default convention as lib/api.ts — see there for why.
const API_URL = import.meta.env.VITE_API_URL ?? "";

export interface SessionEvent {
  sessionId: string;
  seq: number;
  ts: string;
  payload: { type: string; [key: string]: unknown };
}

interface SessionSnapshot {
  session: {
    id: string;
    status: string;
    provider: string;
    model: string;
    reasoningEffort: string | null;
    realBrowserEnabled: boolean;
    heartbeatEnabled: boolean;
    heartbeatIntervalMinutes: number;
  } | null;
  events: SessionEvent[];
  // false only while a real, unexpected stream drop is being retried (server restart, network
  // blip) — never flips for an intentional teardown (switching sessions, unmounting). Without
  // this, a dropped connection on a RUNNING session looked identical to "the agent is still
  // thinking" — no visible signal distinguished the two, which is exactly the kind of silent
  // stall the project's resilience principle exists to rule out.
  connected: boolean;
}

// Reconcile-on-reconnect: subscribe to the live stream first (buffered, not
// rendered), THEN fetch a snapshot, THEN replay buffered events with
// seq > watermark, deduped by seq — guarantees live view and reload render
// identical state.
// Inserts assuming `arr` is already seq-sorted — O(1) append except for rare
// out-of-order frames.
function insertSorted(arr: SessionEvent[], event: SessionEvent) {
  let i = arr.length;
  while (i > 0 && arr[i - 1].seq > event.seq) i--;
  arr.splice(i, 0, event);
}

// resetKey: bump it (e.g. after an edit/retry POST resolves) to force a full
// snapshot re-fetch — the same reconcile-on-reconnect path a session switch already runs.
// ingest() is dedup-only and never shrinks sortedEvents, so a server-side truncate needs this
// rather than incremental removal to become visible.
export function useSessionEvents(sessionId: string | null, resetKey: number = 0) {
  const [snapshot, setSnapshot] = useState<SessionSnapshot>({ session: null, events: [], connected: true });
  const seenSeqs = useRef<Set<number>>(new Set());
  const sortedEvents = useRef<SessionEvent[]>([]);
  // Latest session.status_changed event seen so far, tracked incrementally
  // instead of re-scanning the whole event list backward on every frame.
  const latestStatusEvent = useRef<SessionEvent | null>(null);

  useEffect(() => {
    if (!sessionId) {
      setSnapshot({ session: null, events: [], connected: true });
      return;
    }
    let cancelled = false;
    let cursor = 0;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    // Aborting the in-flight fetch is what actually stops the old session's
    // stream when we switch chats — without it, a late frame from the previous
    // session can still ingest into the shared refs below and clobber the new
    // session's rendered state (the "URL changed but UI didn't" bug).
    const controller = new AbortController();
    seenSeqs.current = new Set();
    sortedEvents.current = [];
    latestStatusEvent.current = null;

    function ingest(event: SessionEvent) {
      if (cancelled) return;
      if (seenSeqs.current.has(event.seq)) return;
      seenSeqs.current.add(event.seq);
      insertSorted(sortedEvents.current, event);
      if (
        event.payload.type === "session.status_changed" &&
        (!latestStatusEvent.current || event.seq > latestStatusEvent.current.seq)
      ) {
        latestStatusEvent.current = event;
      }
    }

    function applyAndRender() {
      if (cancelled) return;
      // Derive live status from the latest session.status_changed event, not
      // just the connect-time snapshot, or the header goes stale mid-run.
      const statusEvent = latestStatusEvent.current;
      setSnapshot((prev) => ({
        session:
          prev.session && statusEvent
            ? { ...prev.session, status: statusEvent.payload.to as string }
            : prev.session,
        events: [...sortedEvents.current],
        connected: prev.connected,
      }));
    }

    function setConnected(connected: boolean) {
      if (cancelled) return; // an intentional teardown, not a real disconnect worth surfacing
      setSnapshot((prev) => (prev.connected === connected ? prev : { ...prev, connected }));
    }

    async function connectStream(since: number) {
      let res: Response;
      try {
        res = await fetch(`${API_URL}/api/sessions/${sessionId}/stream?since=${since}`, {
          headers: { Accept: "text/event-stream" },
          credentials: "include",
          signal: controller.signal,
        });
      } catch {
        // Aborted on cleanup, or a network error. Either way this session's
        // work is done — don't schedule a reconnect for a session we've left.
        return;
      }
      if (cancelled || !res.body) return;
      setConnected(true);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (!cancelled) {
        let value: Uint8Array | undefined;
        let done = false;
        try {
          ({ value, done } = await reader.read());
        } catch {
          // Aborted on cleanup — stop without reconnecting.
          break;
        }
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const frames = buf.split("\n\n");
        buf = frames.pop() ?? "";
        for (const frame of frames) {
          const dataLine = frame.split("\n").find((l) => l.startsWith("data:"));
          if (!dataLine) continue;
          const event = JSON.parse(dataLine.slice(5).trim()) as SessionEvent;
          ingest(event);
          cursor = Math.max(cursor, event.seq);
        }
        applyAndRender();
      }
      // Stream ended (network blip, server restart) — reconnect from the last
      // seq seen, but only if we haven't been cancelled (switched chats).
      if (!cancelled) {
        setConnected(false);
        reconnectTimer = setTimeout(() => connectAndReconcile(cursor), 1000);
      }
    }

    async function connectAndReconcile(resumeFrom: number) {
      // Start the live stream first (it buffers frames) without awaiting it,
      // so it runs concurrently with the snapshot fetch below.
      const streamPromise = connectStream(resumeFrom);

      let res: Response;
      try {
        res = await fetch(`${API_URL}/api/sessions/${sessionId}`, {
          credentials: "include",
          signal: controller.signal,
        });
      } catch {
        return;
      }
      if (cancelled) return;
      const data = (await res.json()) as SessionSnapshot;
      for (const event of data.events) ingest(event);
      setSnapshot((prev) => ({ ...prev, session: data.session }));
      applyAndRender();

      await streamPromise;
    }

    connectAndReconcile(0);
    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      controller.abort();
    };
  }, [sessionId, resetKey]);

  return snapshot;
}
