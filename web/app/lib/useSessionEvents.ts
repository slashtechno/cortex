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
  session: { id: string; status: string; mode: string; provider: string; model: string } | null;
  events: SessionEvent[];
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

export function useSessionEvents(sessionId: string | null) {
  const [snapshot, setSnapshot] = useState<SessionSnapshot>({ session: null, events: [] });
  const seenSeqs = useRef<Set<number>>(new Set());
  const sortedEvents = useRef<SessionEvent[]>([]);
  // Latest session.status_changed event seen so far, tracked incrementally
  // instead of re-scanning the whole event list backward on every frame.
  const latestStatusEvent = useRef<SessionEvent | null>(null);

  useEffect(() => {
    if (!sessionId) {
      setSnapshot({ session: null, events: [] });
      return;
    }
    let cancelled = false;
    let cursor = 0;
    seenSeqs.current = new Set();
    sortedEvents.current = [];
    latestStatusEvent.current = null;

    function ingest(event: SessionEvent) {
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
      // Derive live status from the latest session.status_changed event, not
      // just the connect-time snapshot, or the header goes stale mid-run.
      const statusEvent = latestStatusEvent.current;
      setSnapshot((prev) => ({
        session:
          prev.session && statusEvent
            ? { ...prev.session, status: statusEvent.payload.to as string }
            : prev.session,
        events: [...sortedEvents.current],
      }));
    }

    async function connectStream(since: number) {
      const res = await fetch(`${API_URL}/api/sessions/${sessionId}/stream?since=${since}`, {
        headers: { Accept: "text/event-stream" },
        credentials: "include",
      });
      if (cancelled || !res.body) return;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (!cancelled) {
        const { value, done } = await reader.read();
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
      // Stream ended (network blip, server restart) — reconnect from the last seq seen.
      if (!cancelled) {
        setTimeout(() => connectAndReconcile(cursor), 1000);
      }
    }

    async function connectAndReconcile(resumeFrom: number) {
      // Start the live stream first (it buffers frames) without awaiting it,
      // so it runs concurrently with the snapshot fetch below.
      const streamPromise = connectStream(resumeFrom);

      const res = await fetch(`${API_URL}/api/sessions/${sessionId}`, { credentials: "include" });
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
    };
  }, [sessionId]);

  return snapshot;
}
