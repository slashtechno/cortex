import { db } from "../db/client.ts";
import { setStatus } from "../db/sessions.ts";
import { appendEvent } from "../db/events.ts";
import { requestStop } from "./abort.ts";
import type { SessionRow } from "@cortex/shared";

// "7h 12m" (or "45m", or "3h") — shared by the resume-interrupt reason below and
// scheduler/tick.ts's late-run `lateBy` field, so both read the same way instead of two
// independent roundings of the same milliseconds.
export function formatDuration(ms: number): string {
  const totalMinutes = Math.round(ms / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

// Sibling to run/recovery.ts's reconcileOrphanedRuns, triggered by scheduler/tick.ts detecting a
// sleep/resume gap instead of process boot. Docker Desktop suspends and resumes its VM with the
// host, so a laptop sleep never restarts `app`'s process — reconcileOrphanedRuns (boot-only)
// never sees a session left RUNNING across the gap. Instead its model call's socket dies during
// sleep and [model].timeout_s only fires minutes to hours *after* wake, then the scheduler's own
// same-day retry picks it up later still. Two real scheduled runs took 1h49m and 3h39m to
// self-heal this way — this function catches the same case within one tick instead.
//
// A RUNNING session whose last event predates the sleep gap has nothing to say for itself during
// or after the alleged sleep — it was genuinely mid-run when the machine went down, not a run
// that started fresh after wake (which would already have a recent event). Only that session is
// touched; a session still legitimately running the same tick cycle it started in is left alone.
export function reconcileStaleRunningSessions(asleepForMs: number): { reconciled: string[] } {
  const running = db.query<SessionRow, []>("SELECT * FROM sessions WHERE status = 'RUNNING'").all();
  const cutoff = Date.now() - asleepForMs;

  const reconciled: string[] = [];
  for (const row of running) {
    // Guarded per-row, same reasoning as reconcileOrphanedRuns: one bad row shouldn't take
    // the whole tick down.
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
      // retryable: true, same field failRun's own "network blip" errors set — lets tick.ts's
      // retryLaterIfTransientFailure pull a recurring job's next run back in, since markRun
      // already advanced next_run_at to the cron's next occurrence before this run started.
      appendEvent(row.id, { type: "error", message: `Aborted after ~${asleepFor} asleep`, retryable: true });
      setStatus(row.id, "ERROR");
      // The process itself never restarted (that's the whole bug), so the run's AbortController
      // is still live in this process — abort it so a socket that reconnects after we've already
      // recorded ERROR can't still land a late assistant.message/FINISHED underneath it. If the
      // run does notice the abort, it appends its own trailing "User stopped" error event via
      // failRun; harmless (setStatus no-ops on an already-ERROR session) but left as a known,
      // small trade-off over leaving the dead call live.
      requestStop(row.id);
      reconciled.push(row.id);
    } catch (err) {
      console.error(`Failed to reconcile stale RUNNING session ${row.id} after resume:`, err);
    }
  }

  return { reconciled };
}
