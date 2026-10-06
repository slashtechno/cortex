// A session's heartbeat is a row in `jobs` aimed at it (scheduler/jobs.ts); this is its session-shaped API.
import { randomUUID } from "node:crypto";
import { db } from "./client.ts";
import { getSession, requireSession } from "./sessions.ts";
import type { Session } from "@cortex/shared";

const HEARTBEAT_GOAL = "Continue autonomously on whatever you were doing, or check in on anything you're tracking.";

export function setHeartbeat(sessionId: string, opts: { enabled: boolean; intervalMinutes?: number }): Session {
  const current = requireSession(sessionId);
  const intervalMinutes = opts.intervalMinutes ?? current.heartbeatIntervalMinutes;
  if (intervalMinutes < 1) throw new Error("intervalMinutes must be at least 1");
  const now = new Date();
  // Enabled: due an interval after the last beat, or at once if it never fired.
  const lastFired = current.heartbeatLastFiredAt;
  const nextRunAt = !opts.enabled
    ? null
    : lastFired
      ? new Date(new Date(lastFired).getTime() + intervalMinutes * 60_000).toISOString()
      : now.toISOString();
  db.query(
    `INSERT INTO jobs (id, name, cron, goal, status, run_once, next_run_at, created_at, target_session_id, every_minutes)
     VALUES (?, ?, '', ?, ?, 0, ?, ?, ?, ?)
     ON CONFLICT(target_session_id) WHERE target_session_id IS NOT NULL DO UPDATE SET
       status = excluded.status,
       every_minutes = excluded.every_minutes,
       next_run_at = excluded.next_run_at,
       consecutive_failures = CASE WHEN excluded.status = 'approved' THEN 0 ELSE consecutive_failures END`
  ).run(
    randomUUID(),
    `heartbeat:${sessionId}`,
    HEARTBEAT_GOAL,
    opts.enabled ? "approved" : "deactivated",
    nextRunAt,
    now.toISOString(),
    sessionId,
    intervalMinutes
  );
  db.query("UPDATE sessions SET updated_at = ? WHERE id = ?").run(now.toISOString(), sessionId);
  return getSession(sessionId)!;
}

export function markHeartbeatFired(sessionId: string, firedAt = new Date()): void {
  db.query(
    "UPDATE jobs SET last_run_at = ?, next_run_at = strftime('%Y-%m-%dT%H:%M:%fZ', ?, '+' || every_minutes || ' minutes') WHERE target_session_id = ?"
  ).run(firedAt.toISOString(), firedAt.toISOString(), sessionId);
}

export function resetHeartbeatFailures(sessionId: string): void {
  db.query("UPDATE jobs SET consecutive_failures = 0 WHERE target_session_id = ?").run(sessionId);
}

// Returns the new count.
export function recordHeartbeatFailure(sessionId: string): number {
  db.query("UPDATE jobs SET consecutive_failures = consecutive_failures + 1 WHERE target_session_id = ?").run(sessionId);
  return (
    db
      .query<{ n: number }, [string]>("SELECT consecutive_failures AS n FROM jobs WHERE target_session_id = ?")
      .get(sessionId)?.n ?? 0
  );
}
