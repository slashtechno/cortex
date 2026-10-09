// The sessions index: what the sidebar lists and the routes look up. Run state (messages, tool calls, approvals)
// lives in the run store; `status` and `last_error` here are a cache of it, refreshed after each change.
import { db } from "./client.ts";
import { rowToSession, type ApprovalMode, type Session, type SessionRow, type SessionStatus, type RunTrigger } from "@cortex/shared";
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
  mode?: ApprovalMode;
  projectId?: string | null;
  // Tool names this session's runs may use; omitted means every tool.
  allowedTools?: string[] | null;
}): Session {
  const id = randomUUID();
  const now = new Date().toISOString();
  // A scheduled job's runs share one folder named for the job; a chat gets a short id that never changes.
  const folder = opts.jobId ? `job-${opts.jobId}` : id.slice(0, 8);
  db.query(
    `INSERT INTO sessions (id, user, title, title_source, status, provider, model, reasoning_effort, trigger, job_id, allowed_tools, mode, project_id, folder, created_at, updated_at)
     VALUES (?, 'default', ?, ?, 'IDLE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    opts.title ?? null,
    opts.title ? "fallback" : "none",
    opts.provider,
    opts.model,
    opts.reasoningEffort ?? null,
    opts.trigger ?? "chat",
    opts.jobId ?? null,
    opts.allowedTools ? JSON.stringify(opts.allowedTools) : null,
    opts.mode ?? "strict",
    opts.projectId ?? null,
    folder,
    now,
    now
  );
  return getSession(id)!;
}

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
  return db
    .query<SessionRow, []>(`${SESSION_SELECT} ORDER BY s.updated_at DESC, s.rowid DESC`)
    .all()
    .map(rowToSession);
}

export function getConversationId(sessionId: string): string | null {
  return db.query<{ conversation_id: string | null }, [string]>("SELECT conversation_id FROM sessions WHERE id = ?").get(sessionId)?.conversation_id ?? null;
}

export function setConversationId(sessionId: string, conversationId: string): void {
  db.query("UPDATE sessions SET conversation_id = ? WHERE id = ?").run(conversationId, sessionId);
}

// The folder name under chats/ (or under a project's chats/); fixed at creation.
export function getFolder(sessionId: string): string {
  const row = db.query<{ folder: string | null }, [string]>("SELECT folder FROM sessions WHERE id = ?").get(sessionId);
  if (!row?.folder) throw new Error(`Session ${sessionId} has no folder`);
  return row.folder;
}

// Sessions the index believes are still active, for the runtime to pick up again after a restart.
export function listActiveConversations(): { sessionId: string; conversationId: string }[] {
  return db
    .query<{ id: string; conversation_id: string }, []>(
      "SELECT id, conversation_id FROM sessions WHERE conversation_id IS NOT NULL AND status IN ('RUNNING','WAITING_FOR_CONFIRMATION')"
    )
    .all()
    .map((r) => ({ sessionId: r.id, conversationId: r.conversation_id }));
}

export function findSessionByConversation(conversationId: string): string | null {
  return db.query<{ id: string }, [string]>("SELECT id FROM sessions WHERE conversation_id = ?").get(conversationId)?.id ?? null;
}

// The runtime reports each change of status; this is the only writer of `status`.
export function cacheStatus(sessionId: string, status: SessionStatus, error?: string): void {
  db.query("UPDATE sessions SET status = ?, last_error = ?, updated_at = ? WHERE id = ?").run(status, status === "ERROR" ? (error ?? null) : null, new Date().toISOString(), sessionId);
}

export function truncatedTitle(text: string): string {
  const line = text.trim().split("\n")[0] ?? "";
  return line.length > 60 ? `${line.slice(0, 60)}…` : line;
}

// The first line of the first message names the chat until the model or the user names it.
export function setFallbackTitle(sessionId: string, text: string): void {
  const title = truncatedTitle(text);
  if (!title) return;
  db.query("UPDATE sessions SET title = ?, title_source = 'fallback' WHERE id = ? AND title_source = 'none'").run(title, sessionId);
}

// The model's title replaces a fallback but never a name the user chose.
export function setModelTitle(sessionId: string, title: string): void {
  db.query("UPDATE sessions SET title = ?, title_source = 'model' WHERE id = ? AND title_source IN ('none','fallback')").run(title.trim().slice(0, 200), sessionId);
}

export function renameSession(sessionId: string, title: string): Session {
  requireSession(sessionId);
  const trimmed = title.trim().slice(0, 200);
  if (!trimmed) throw new Error("title required");
  db.query("UPDATE sessions SET title = ?, title_source = 'user', updated_at = ? WHERE id = ?").run(trimmed, new Date().toISOString(), sessionId);
  return getSession(sessionId)!;
}

// Explicit per-session opt-in. Allowed in any status, since flipping it does not desync a run in flight.
export function setRealBrowserEnabled(sessionId: string, enabled: boolean): Session {
  requireSession(sessionId);
  db.query("UPDATE sessions SET real_browser_enabled = ?, updated_at = ? WHERE id = ?").run(enabled ? 1 : 0, new Date().toISOString(), sessionId);
  return getSession(sessionId)!;
}

export function setMode(sessionId: string, mode: ApprovalMode): Session {
  requireSession(sessionId);
  db.query("UPDATE sessions SET mode = ? WHERE id = ?").run(mode, sessionId);
  return getSession(sessionId)!;
}

export function getMode(sessionId: string): ApprovalMode {
  return db.query<{ mode: string }, [string]>("SELECT mode FROM sessions WHERE id = ?").get(sessionId)?.mode === "auto" ? "auto" : "strict";
}

export function setArchived(sessionId: string, archived: boolean): Session {
  requireSession(sessionId);
  db.query("UPDATE sessions SET archived = ?, updated_at = ? WHERE id = ?").run(archived ? 1 : 0, new Date().toISOString(), sessionId);
  return getSession(sessionId)!;
}

// Only while not running: a model change under a live run would desync the request already in flight.
export function updateSessionSettings(
  sessionId: string,
  changes: { provider?: string; model?: string; reasoningEffort?: string | null }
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
  db.query("UPDATE sessions SET provider = ?, model = ?, reasoning_effort = ?, updated_at = ? WHERE id = ?").run(
    changes.provider ?? current.provider,
    changes.model ?? current.model,
    reasoningEffort,
    new Date().toISOString(),
    sessionId
  );
  return getSession(sessionId)!;
}
