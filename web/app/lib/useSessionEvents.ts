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
// seq > watermark, deduped by seq. This is what guarantees a live view and a
// page reload always render the identical state — the actual fix for
// cortex's worst historical bug class (SSE/reload desync).
export function useSessionEvents(sessionId: string | null) {
  const [snapshot, setSnapshot] = useState<SessionSnapshot>({ session: null, events: [] });
  const eventsBySeq = useRef<Map<number, SessionEvent>>(new Map());

  useEffect(() => {
    if (!sessionId) {
      setSnapshot({ session: null, events: [] });
      return;
    }
    let cancelled = false;
    let cursor = 0;
    eventsBySeq.current = new Map();

    function applyAndRender() {
      const events = [...eventsBySeq.current.values()].sort((a, b) => a.seq - b.seq);
      // Derive live status from the latest session.status_changed event, not
      // just the snapshot fetched at connect time — otherwise the displayed
      // status goes stale the moment a run actually starts/finishes, even
      // though the underlying session state is correctly up to date. Caught
      // via real browser testing: header kept showing IDLE after a run had
      // already reached FINISHED.
      const latestStatusEvent = [...events]
        .reverse()
        .find((e) => e.payload.type === "session.status_changed");
      setSnapshot((prev) => ({
        session:
          prev.session && latestStatusEvent
            ? { ...prev.session, status: latestStatusEvent.payload.to as string }
            : prev.session,
        events,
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
          if (!eventsBySeq.current.has(event.seq)) {
            eventsBySeq.current.set(event.seq, event);
            cursor = Math.max(cursor, event.seq);
          }
        }
        applyAndRender();
      }
      // Stream ended (network blip, server restart) — reconnect from the
      // last seq we actually saw, same reconcile sequence as initial connect.
      if (!cancelled) {
        setTimeout(() => connectAndReconcile(cursor), 1000);
      }
    }

    async function connectAndReconcile(resumeFrom: number) {
      // Start the live stream first (it buffers into eventsBySeq as frames
      // arrive) — don't await it, let it run concurrently with the snapshot
      // fetch below, which is what closes the snapshot/live race.
      const streamPromise = connectStream(resumeFrom);

      const res = await fetch(`${API_URL}/api/sessions/${sessionId}`, { credentials: "include" });
      if (cancelled) return;
      const data = (await res.json()) as SessionSnapshot;
      for (const event of data.events) {
        if (!eventsBySeq.current.has(event.seq)) eventsBySeq.current.set(event.seq, event);
      }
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
