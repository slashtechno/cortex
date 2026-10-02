import { useEffect, useState } from "react";
import { insertSorted, startSessionStream, type SessionEvent, type SnapshotSession } from "./sessionStream.ts";

export type { SessionEvent, SnapshotSession };

interface SessionSnapshot {
  session: SnapshotSession | null;
  events: SessionEvent[];
  // False only while an unexpected stream drop is being retried, never for an intentional
  // teardown (switching sessions, unmounting).
  connected: boolean;
}

const EMPTY: SessionSnapshot = { session: null, events: [], connected: true };

// resetKey: bump it (e.g. after an edit/retry POST resolves) to force a full snapshot re-fetch.
// Events are only ever added here, so a server-side truncate needs a refetch rather than
// incremental removal to become visible.
export function useSessionEvents(sessionId: string | null, resetKey: number = 0) {
  const [snapshot, setSnapshot] = useState<SessionSnapshot>(EMPTY);

  useEffect(() => {
    if (!sessionId) {
      setSnapshot(EMPTY);
      return;
    }
    let cancelled = false;
    const seen = new Set<number>();
    const sorted: SessionEvent[] = [];
    // Tracked incrementally instead of re-scanning the event list on every frame.
    let latestStatusEvent: SessionEvent | null = null;

    const stop = startSessionStream(sessionId, {
      onEvent(event) {
        if (cancelled || seen.has(event.seq)) return;
        seen.add(event.seq);
        insertSorted(sorted, event);
        if (event.payload.type === "session.status_changed" && (!latestStatusEvent || event.seq > latestStatusEvent.seq)) {
          latestStatusEvent = event;
        }
      },
      onSnapshot(session) {
        if (!cancelled) setSnapshot((prev) => ({ ...prev, session }));
      },
      onBatch() {
        if (cancelled) return;
        // The header's status comes from the latest status_changed event, not the connect-time snapshot.
        const statusEvent = latestStatusEvent;
        setSnapshot((prev) => ({
          session:
            prev.session && statusEvent && statusEvent.payload.type === "session.status_changed"
              ? { ...prev.session, status: statusEvent.payload.to }
              : prev.session,
          events: [...sorted],
          connected: prev.connected,
        }));
      },
      onConnected(connected) {
        if (!cancelled) setSnapshot((prev) => (prev.connected === connected ? prev : { ...prev, connected }));
      },
    });
    return () => {
      cancelled = true;
      stop();
    };
  }, [sessionId, resetKey]);

  return snapshot;
}
