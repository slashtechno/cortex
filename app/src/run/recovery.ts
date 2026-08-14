import { db } from "../db/client.ts";
import { setStatus } from "../db/sessions.ts";
import { appendEvent } from "../db/events.ts";
import type { SessionRow } from "@cortex/shared";

// Runs once before the server starts accepting requests. A fresh process has
// no live runs yet, so any session still marked RUNNING from before this
// process started must have crashed mid-run — reconcile it to ERROR rather
// than silently resuming (a human must click Resume, same reasoning as
// unattended-resume being exactly the autonomy this app gates behind a
// person). WAITING_FOR_CONFIRMATION needs no handling here at all: the
// pending call is already a durable event and the status is already a
// resting state — that's the concrete proof the old interrupt-race bug
// (a crash between an approval pause firing and the banner registering)
// can't happen in this design.
export function reconcileOrphanedRuns(): { reconciled: string[] } {
  const running = db
    .query<SessionRow, []>("SELECT * FROM sessions WHERE status = 'RUNNING'")
    .all();

  const reconciled: string[] = [];
  for (const row of running) {
    // Guarded per-row, not around the whole loop: this runs once at boot,
    // before the server accepts any requests, so an unguarded throw here
    // would crash the entire process before it ever starts — taking down
    // every session, not just the one row whose write failed. One bad row
    // (or a DB that's still broken despite client.ts's recovery pass
    // running first) is logged and skipped so every other orphaned session
    // still gets reconciled and the app still comes up.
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
