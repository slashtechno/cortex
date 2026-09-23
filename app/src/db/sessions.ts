import { db } from "./client.ts";
import { appendEvent } from "./events.ts";
import { rowToSession, type Session, type SessionRow, type SessionStatus } from "@cortex/shared";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { sessionDir } from "../sessionData/store.ts";
import { destroySandbox, releaseTerminalPinNow } from "../sandbox/manager.ts";

export function createSession(opts: {
  provider: string;
  model: string;
  reasoningEffort?: string | null;
  trigger?: "chat" | "scheduled" | "heartbeat";
  title?: string;
  jobId?: string | null;
}): Session {
  const id = randomUUID();
  const now = new Date().toISOString();
  db.query(
    `INSERT INTO sessions (id, user, title, status, provider, model, reasoning_effort, trigger, job_id, created_at, updated_at)
     VALUES (?, 'default', ?, 'IDLE', ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    opts.title ?? null,
    opts.provider,
    opts.model,
    opts.reasoningEffort ?? null,
    opts.trigger ?? "chat",
    opts.jobId ?? null,
    now,
    now
  );
  appendEvent(id, { type: "session.status_changed", from: null, to: "IDLE" });
  return getSession(id)!;
}

export function getSession(id: string): Session | null {
  const row = db.query<SessionRow, [string]>("SELECT * FROM sessions WHERE id = ?").get(id);
  return row ? rowToSession(row) : null;
}

// updated_at has millisecond resolution -- two writes landing in the same millisecond would tie
// under it alone, leaving SQLite's tie-break unspecified. rowid (reflects insertion, not update,
// order -- an imperfect but deterministic tie-break, and the only one on rows sharing a
// millisecond) removes the timing dependence; sessions isn't a WITHOUT ROWID table.
export function listSessions(): Session[] {
  const rows = db
    .query<SessionRow, []>("SELECT * FROM sessions ORDER BY updated_at DESC, rowid DESC")
    .all();
  return rows.map(rowToSession);
}

// Status transitions are themselves events, not silent column writes — so a
// reload replaying the event log sees exactly the same status history a live
// SSE viewer saw.
export function setStatus(sessionId: string, status: SessionStatus): void {
  const current = getSession(sessionId);
  if (!current) throw new Error(`Unknown session ${sessionId}`);
  if (current.status === status) return;
  const now = new Date().toISOString();
  db.query("UPDATE sessions SET status = ?, updated_at = ? WHERE id = ?").run(
    status,
    now,
    sessionId
  );
  appendEvent(sessionId, { type: "session.status_changed", from: current.status, to: status });
}

function truncatedTitle(text: string): string {
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
}

// Auto-titling: the first user message becomes the session's title (truncated), so the
// chat list (see routes/chat.ts) shows something a human can recognize instead of a bare
// UUID + timestamp. No-op once a title is already set. Returns the title it wrote (or null
// if it was a no-op) so callers can later replace it with an AI-generated one — see
// setAiTitleIfUnchanged below, which only overwrites if the title still matches this.
export function setTitleIfUnset(sessionId: string, text: string): string | null {
  const current = getSession(sessionId);
  if (!current || current.title) return null;
  const title = truncatedTitle(text);
  db.query("UPDATE sessions SET title = ? WHERE id = ?").run(title, sessionId);
  return title;
}

// Overwrites the truncated auto-title with an AI-generated one, but only if the title is
// still exactly the truncated fallback setTitleIfUnset wrote — guards against clobbering a
// manual rename that happened while the (async, non-blocking) title generation was in flight.
export function setAiTitleIfUnchanged(sessionId: string, fallbackTitle: string, aiTitle: string): void {
  const current = getSession(sessionId);
  if (!current || current.title !== fallbackTitle) return;
  db.query("UPDATE sessions SET title = ? WHERE id = ?").run(aiTitle, sessionId);
}

// Explicit per-session opt-in, never auto-detected — see permissions/
// tiers.ts's isRealBrowserActive, which is the only reader of this column
// that matters (it decides whether browser tool calls resolve to "egress"
// instead of "sandboxed" — see ToolDef.dynamicTrust). Toggleable any time,
// unlike provider/model, since flipping it doesn't desync anything in flight.
export function setRealBrowserEnabled(sessionId: string, enabled: boolean): Session {
  const current = getSession(sessionId);
  if (!current) throw new Error(`Unknown session ${sessionId}`);
  db.query("UPDATE sessions SET real_browser_enabled = ?, updated_at = ? WHERE id = ?").run(
    enabled ? 1 : 0,
    new Date().toISOString(),
    sessionId
  );
  return getSession(sessionId)!;
}

export function setHeartbeat(sessionId: string, opts: { enabled: boolean; intervalMinutes?: number }): Session {
  const current = getSession(sessionId);
  if (!current) throw new Error(`Unknown session ${sessionId}`);
  const intervalMinutes = opts.intervalMinutes ?? current.heartbeatIntervalMinutes;
  if (intervalMinutes < 1) throw new Error("intervalMinutes must be at least 1");
  db.query(
    "UPDATE sessions SET heartbeat_enabled = ?, heartbeat_interval_minutes = ?, updated_at = ? WHERE id = ?"
  ).run(opts.enabled ? 1 : 0, intervalMinutes, new Date().toISOString(), sessionId);
  return getSession(sessionId)!;
}

export function markHeartbeatFired(sessionId: string, firedAt = new Date()): void {
  db.query("UPDATE sessions SET heartbeat_last_fired_at = ? WHERE id = ?").run(firedAt.toISOString(), sessionId);
}

// Sessions whose heartbeat is enabled and due — never fired yet, or the
// interval has elapsed since the last beat. Status filtering (skip
// RUNNING/WAITING_FOR_CONFIRMATION) happens in the caller, not here, since
// that's a run-safety concern, not a query concern.
export function listHeartbeatDueSessions(now = new Date()): Session[] {
  const rows = db
    .query<SessionRow, []>("SELECT * FROM sessions WHERE heartbeat_enabled = 1")
    .all();
  return rows
    .map(rowToSession)
    .filter((s: Session) => {
      if (!s.heartbeatLastFiredAt) return true;
      const dueAt = new Date(s.heartbeatLastFiredAt).getTime() + s.heartbeatIntervalMinutes * 60_000;
      return now.getTime() >= dueAt;
    });
}

// Called once at boot, after orphaned-run reconcile, so a session legitimately
// RUNNING across a restart never gets swept mid-reconcile.
export async function pruneSessionsOlderThan(days: number): Promise<number> {
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const stale = db.query<{ id: string }, [string]>("SELECT id FROM sessions WHERE updated_at < ?").all(cutoff);
  for (const { id } of stale) await deleteSession(id);
  return stale.length;
}

export function renameSession(sessionId: string, title: string): Session {
  const current = getSession(sessionId);
  if (!current) throw new Error(`Unknown session ${sessionId}`);
  const trimmed = title.trim().slice(0, 200);
  if (!trimmed) throw new Error("title required");
  db.query("UPDATE sessions SET title = ?, updated_at = ? WHERE id = ?").run(
    trimmed,
    new Date().toISOString(),
    sessionId
  );
  return getSession(sessionId)!;
}

// events and processes both declare ON DELETE CASCADE on session_id (see the schema migration),
// and events_fts is kept in sync by a trigger on events — so a single DELETE here is enough to
// take every DB row with it; nothing here has to remember to delete child rows first or in a
// particular order. Two things a database constraint can't reach still need an explicit call:
// the on-disk session data dir (uploads, artifacts — no DB row of its own to cascade from) and a
// live sandbox container (destroySandbox is only ever called from loop.ts/failRun.ts's own
// terminal transitions, which a session deleted mid-RUNNING never reaches). destroySandbox
// no-ops instantly (no docker call at all) for the overwhelming majority of sessions that never
// created a sandbox in the first place.
export async function deleteSession(sessionId: string): Promise<void> {
  db.query("DELETE FROM sessions WHERE id = ?").run(sessionId);
  // Deliberately NOT destroySandboxUnlessPinned: an open terminal must never keep a deleted
  // session's container running. releaseTerminalPinNow first just clears the bookkeeping entry;
  // destroySandbox itself tears down the container (and everything running in it, terminal
  // included) regardless.
  releaseTerminalPinNow(sessionId);
  await destroySandbox(sessionId).catch((err) =>
    console.error(`Session ${sessionId}: failed to tear down sandbox on delete:`, err)
  );
  await rm(sessionDir(sessionId), { recursive: true, force: true });
}

// Only permitted while a session is IDLE or FINISHED — changing the
// provider/model out from under a RUNNING or WAITING_FOR_CONFIRMATION
// run would desync the model call from the checks already in flight for it.
export function updateSessionSettings(
  sessionId: string,
  changes: {
    provider?: string;
    model?: string;
    reasoningEffort?: string | null;
  }
): Session {
  const current = getSession(sessionId);
  if (!current) throw new Error(`Unknown session ${sessionId}`);
  if (current.status === "RUNNING" || current.status === "WAITING_FOR_CONFIRMATION") {
    throw new Error(`Cannot change settings while session is ${current.status}`);
  }
  // A provider/model switch invalidates any reasoning effort carried over from the old model —
  // it's model-specific (see models/discovery.ts's ModelCapabilities) and sending a stale value
  // to a model that doesn't support it is a hard API error, not a no-op. Cleared unless the same
  // request also sets an explicit new value for the model being switched to.
  const switchingModel = changes.provider !== undefined || changes.model !== undefined;
  const reasoningEffort =
    changes.reasoningEffort !== undefined ? changes.reasoningEffort : switchingModel ? null : current.reasoningEffort;
  const now = new Date().toISOString();
  db.query(
    "UPDATE sessions SET provider = ?, model = ?, reasoning_effort = ?, updated_at = ? WHERE id = ?"
  ).run(
    changes.provider ?? current.provider,
    changes.model ?? current.model,
    reasoningEffort,
    now,
    sessionId
  );
  return getSession(sessionId)!;
}

// One-time cleanup for rows that predate two fixes: dead assistant.delta/assistant.reasoning_delta
// rows in sessions that aren't currently RUNNING (skip RUNNING to avoid racing an in-flight
// stream's own per-turn cleanup in run/loop.ts), and events_fts rows orphaned by the
// deleteSession bug fixed alongside this. Idempotent — a no-op once both are clean. Called once
// at boot (see index.ts).
export function backfillEventCleanup(): { deltasDeleted: number; ftsOrphansDeleted: number } {
  const deltas = db
    .query(
      `DELETE FROM events WHERE type IN ('assistant.delta', 'assistant.reasoning_delta')
       AND session_id IN (SELECT id FROM sessions WHERE status != 'RUNNING')`
    )
    .run();
  const ftsOrphans = db.query("DELETE FROM events_fts WHERE session_id NOT IN (SELECT id FROM sessions)").run();
  return { deltasDeleted: deltas.changes ?? 0, ftsOrphansDeleted: ftsOrphans.changes ?? 0 };
}
