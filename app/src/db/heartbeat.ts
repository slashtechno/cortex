import { db } from "./client.ts";
import { getSession, requireSession } from "./sessions.ts";
import { rowToSession, type Session, type SessionRow } from "@cortex/shared";

export function setHeartbeat(sessionId: string, opts: { enabled: boolean; intervalMinutes?: number }): Session {
  const current = requireSession(sessionId);
  const intervalMinutes = opts.intervalMinutes ?? current.heartbeatIntervalMinutes;
  if (intervalMinutes < 1) throw new Error("intervalMinutes must be at least 1");
  db.query(
    "UPDATE sessions SET heartbeat_enabled = ?, heartbeat_interval_minutes = ?, updated_at = ? WHERE id = ?"
  ).run(opts.enabled ? 1 : 0, intervalMinutes, new Date().toISOString(), sessionId);
  if (opts.enabled) resetHeartbeatFailures(sessionId);
  return getSession(sessionId)!;
}

export function markHeartbeatFired(sessionId: string, firedAt = new Date()): void {
  db.query("UPDATE sessions SET heartbeat_last_fired_at = ? WHERE id = ?").run(firedAt.toISOString(), sessionId);
}

// Enabled sessions that never fired or whose interval has elapsed. Callers filter by run status.
export function listHeartbeatDueSessions(now = new Date()): Session[] {
  const rows = db.query<SessionRow, []>("SELECT * FROM sessions WHERE heartbeat_enabled = 1").all();
  return rows.map(rowToSession).filter((s: Session) => {
    if (!s.heartbeatLastFiredAt) return true;
    const dueAt = new Date(s.heartbeatLastFiredAt).getTime() + s.heartbeatIntervalMinutes * 60_000;
    return now.getTime() >= dueAt;
  });
}

export function resetHeartbeatFailures(sessionId: string): void {
  db.query("UPDATE sessions SET heartbeat_failures = 0 WHERE id = ?").run(sessionId);
}

// Returns the new count.
export function recordHeartbeatFailure(sessionId: string): number {
  db.query("UPDATE sessions SET heartbeat_failures = heartbeat_failures + 1 WHERE id = ?").run(sessionId);
  return db.query<{ n: number }, [string]>("SELECT heartbeat_failures AS n FROM sessions WHERE id = ?").get(sessionId)?.n ?? 0;
}
