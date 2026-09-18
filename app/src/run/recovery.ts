import { db } from "../db/client.ts";
import { setStatus } from "../db/sessions.ts";
import { appendEvent } from "../db/events.ts";
import type { SessionRow } from "@cortex/shared";

// Runs once before the server starts accepting requests. A fresh process has no
// live runs, so any session still marked RUNNING must have crashed mid-run —
// reconciled to ERROR, never silently resumed. WAITING_FOR_CONFIRMATION needs no
// handling: the pending call is already a durable event and a resting state.
// Sibling for the case where the process never restarted but the host slept
// underneath it: see run/resumeRecovery.ts's reconcileStaleRunningSessions,
// triggered by scheduler/tick.ts detecting a sleep/resume gap instead of boot.
export function reconcileOrphanedRuns(): { reconciled: string[] } {
  const running = db
    .query<SessionRow, []>("SELECT * FROM sessions WHERE status = 'RUNNING'")
    .all();

  const reconciled: string[] = [];
  for (const row of running) {
    // Guarded per-row: an unguarded throw here would crash the process before it
    // starts, taking down every session instead of just the one bad row.
    try {
      appendEvent(row.id, {
        type: "session.interrupted",
        reason: "server restarted mid-run",
      });
      setStatus(row.id, "ERROR");
      reconciled.push(row.id);
    } catch (err) {
      console.error(`Failed to reconcile orphaned session ${row.id}:`, err);
    }
  }

  return { reconciled };
}
