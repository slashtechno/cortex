import { db } from "../db/client.ts";
import { setStatus } from "../db/sessions.ts";
import { appendEvent } from "../db/events.ts";
import { formatDuration } from "../lib/duration.ts";
import { requestStop } from "./abort.ts";
import type { SessionRow } from "@cortex/shared";

function listRunningSessions(): SessionRow[] {
  return db.query<SessionRow, []>("SELECT * FROM sessions WHERE status = 'RUNNING'").all();
}

// Runs once before the server accepts requests. A fresh process has no live runs, so a session
// still RUNNING crashed mid-run: it becomes ERROR and is never silently resumed.
// WAITING_FOR_CONFIRMATION needs no handling; the pending call is a durable event.
export function reconcileOrphanedRuns(): { reconciled: string[] } {
  const reconciled: string[] = [];
  for (const row of listRunningSessions()) {
    // Per-row guard: one bad row must not stop the server from starting.
    try {
      appendEvent(row.id, { type: "session.interrupted", reason: "server restarted mid-run" });
      setStatus(row.id, "ERROR");
      reconciled.push(row.id);
    } catch (err) {
      console.error(`Failed to reconcile orphaned session ${row.id}:`, err);
    }
  }
  return { reconciled };
}

// A laptop sleep never restarts the process, so boot recovery misses runs whose model socket died
// during the gap. Called by the scheduler tick when it detects such a gap. A RUNNING session whose
// last event predates the gap was mid-run when the machine slept; sessions with newer events are left alone.
export function reconcileStaleRunningSessions(asleepForMs: number): { reconciled: string[] } {
  const cutoff = Date.now() - asleepForMs;
  const reconciled: string[] = [];
  for (const row of listRunningSessions()) {
    try {
      const last = db
        .query<{ ts: string | null }, [string]>("SELECT MAX(ts) AS ts FROM events WHERE session_id = ?")
        .get(row.id);
      if (last?.ts && new Date(last.ts).getTime() >= cutoff) continue;

      const asleepFor = formatDuration(asleepForMs);
      appendEvent(row.id, {
        type: "session.interrupted",
        reason: `machine was asleep for ~${asleepFor} — the model call was aborted rather than waiting out a stale timeout`,
      });
      // Retryable, so the scheduler can pull a recurring job's next run back in.
      appendEvent(row.id, { type: "error", message: `Aborted after ~${asleepFor} asleep`, retryable: true });
      setStatus(row.id, "ERROR");
      // The run's controller is still live in this process; abort it so a late reconnect can't write after ERROR.
      requestStop(row.id);
      reconciled.push(row.id);
    } catch (err) {
      console.error(`Failed to reconcile stale RUNNING session ${row.id} after resume:`, err);
    }
  }
  return { reconciled };
}
