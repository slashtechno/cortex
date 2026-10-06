import { db } from "./client.ts";
import { appendEvent } from "./events.ts";
import { rowToSession, type Session, type SessionRow, type SessionStatus, type RunTrigger } from "@cortex/shared";
import { randomUUID } from "node:crypto";

// A session's heartbeat fields come from the job row aimed at it, if any (db/heartbeat.ts).
const SESSION_SELECT = `SELECT s.*,
  COALESCE(j.status = 'approved', 0) AS heartbeat_enabled,
  COALESCE(j.every_minutes, 30) AS heartbeat_interval_minutes,
  j.last_run_at AS heartbeat_last_fired_at
  FROM sessions s LEFT JOIN jobs j ON j.target_session_id = s.id`;

export function createSession(opts: {
  provider: string;
  model: string;
  reasoningEffort?: string | null;
  trigger?: RunTrigger;
  title?: string;
  jobId?: string | null;
  // Tool names this session's runs may use; omitted means every tool.
  allowedTools?: string[] | null;
}): Session {
  const id = randomUUID();
  const now = new Date().toISOString();
  db.query(
    `INSERT INTO sessions (id, user, title, status, provider, model, reasoning_effort, trigger, job_id, allowed_tools, created_at, updated_at)
     VALUES (?, 'default', ?, 'IDLE', ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    opts.title ?? null,
    opts.provider,
    opts.model,
    opts.reasoningEffort ?? null,
    opts.trigger ?? "chat",
    opts.jobId ?? null,
    opts.allowedTools ? JSON.stringify(opts.allowedTools) : null,
    now,
    now
  );
  appendEvent(id, { type: "session.status_changed", from: null, to: "IDLE" });
  return getSession(id)!;
}

// Not part of the Session shape the UI sees: it is enforced in run/startRun.ts, not displayed per session.
export function getSessionAllowedTools(id: string): string[] | null {
  const row = db.query<{ allowed_tools: string | null }, [string]>("SELECT allowed_tools FROM sessions WHERE id = ?").get(id);
  return row?.allowed_tools ? (JSON.parse(row.allowed_tools) as string[]) : null;
}

export function getSession(id: string): Session | null {
  const row = db.query<SessionRow, [string]>(`${SESSION_SELECT} WHERE s.id = ?`).get(id);
  return row ? rowToSession(row) : null;
}

export function requireSession(id: string): Session {
  const session = getSession(id);
  if (!session) throw new Error(`Unknown session ${id}`);
  return session;
}

// rowid breaks ties between writes in the same millisecond (updated_at alone leaves the order unspecified).
export function listSessions(): Session[] {
  const rows = db
    .query<SessionRow, []>(`${SESSION_SELECT} ORDER BY s.updated_at DESC, s.rowid DESC`)
    .all();
  return rows.map(rowToSession);
}

// Status transitions are events, so a reload replaying the log sees the same history as live SSE.
export function setStatus(sessionId: string, status: SessionStatus): void {
  const current = requireSession(sessionId);
  if (current.status === status) return;
  const now = new Date().toISOString();
  db.query("UPDATE sessions SET status = ?, updated_at = ? WHERE id = ?").run(
    status,
    now,
    sessionId
  );
  appendEvent(sessionId, { type: "session.status_changed", from: current.status, to: status });
}

export function truncatedTitle(text: string): string {
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
}

// The first user message becomes the title (truncated). No-op once a title is set; returns the
// title written, or null, so setAiTitleIfUnchanged can later replace it.
export function setTitleIfUnset(sessionId: string, text: string): string | null {
  const current = getSession(sessionId);
  if (!current || current.title) return null;
  const title = truncatedTitle(text);
  db.query("UPDATE sessions SET title = ? WHERE id = ?").run(title, sessionId);
  return title;
}

// Replaces the fallback title only if it is unchanged, so a manual rename made while generation
// was in flight survives.
export function setAiTitleIfUnchanged(sessionId: string, fallbackTitle: string, aiTitle: string): void {
  const current = getSession(sessionId);
  if (!current || current.title !== fallbackTitle) return;
  db.query("UPDATE sessions SET title = ? WHERE id = ?").run(aiTitle, sessionId);
}

// Explicit per-session opt-in. Browser tool calls resolve to "egress" while it is on. Allowed in
// any status, since flipping it does not desync a run in flight.
export function setRealBrowserEnabled(sessionId: string, enabled: boolean): Session {
  requireSession(sessionId);
  db.query("UPDATE sessions SET real_browser_enabled = ?, updated_at = ? WHERE id = ?").run(
    enabled ? 1 : 0,
    new Date().toISOString(),
    sessionId
  );
  return getSession(sessionId)!;
}

export function renameSession(sessionId: string, title: string): Session {
  requireSession(sessionId);
  const trimmed = title.trim().slice(0, 200);
  if (!trimmed) throw new Error("title required");
  db.query("UPDATE sessions SET title = ?, updated_at = ? WHERE id = ?").run(
    trimmed,
    new Date().toISOString(),
    sessionId
  );
  return getSession(sessionId)!;
}

// Only while IDLE or FINISHED: changing provider/model under a live run would desync the model
// call from the checks already in flight.
export function updateSessionSettings(
  sessionId: string,
  changes: {
    provider?: string;
    model?: string;
    reasoningEffort?: string | null;
  }
): Session {
  const current = requireSession(sessionId);
  if (current.status === "RUNNING" || current.status === "WAITING_FOR_CONFIRMATION") {
    throw new Error(`Cannot change settings while session is ${current.status}`);
  }
  // Reasoning effort is model-specific and a stale value is a hard API error on a model that
  // lacks it, so a switch clears it unless the request also sets a new one.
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

// Boot cleanup, idempotent: delta rows in non-RUNNING sessions (RUNNING ones are cleaned by the
// loop's own per-turn cleanup) and events_fts rows whose session is gone.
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
