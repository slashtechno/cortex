import { db } from "./client.ts";
import { appendEvent } from "./events.ts";
import { rowToSession, type Session, type SessionRow, type SessionStatus } from "@cortex/shared";
import { randomUUID } from "node:crypto";

export function createSession(opts: {
  provider: string;
  model: string;
  mode?: "basic" | "ask" | "dangerous";
  trigger?: "chat" | "scheduled" | "heartbeat";
  title?: string;
}): Session {
  const id = randomUUID();
  const now = new Date().toISOString();
  db.query(
    `INSERT INTO sessions (id, user, title, status, mode, provider, model, trigger, created_at, updated_at)
     VALUES (?, 'default', ?, 'IDLE', ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    opts.title ?? null,
    opts.mode ?? "basic",
    opts.provider,
    opts.model,
    opts.trigger ?? "chat",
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

export function listSessions(): Session[] {
  const rows = db
    .query<SessionRow, []>("SELECT * FROM sessions ORDER BY updated_at DESC")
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

// Auto-titling: the first user message becomes the session's title, so the
// chat list (see routes/chat.ts) shows something a human can recognize
// instead of a bare UUID + timestamp. No-op once a title is already set.
export function setTitleIfUnset(sessionId: string, text: string): void {
  const current = getSession(sessionId);
  if (!current || current.title) return;
  const title = text.length > 60 ? `${text.slice(0, 60)}…` : text;
  db.query("UPDATE sessions SET title = ? WHERE id = ?").run(title, sessionId);
}

// Only permitted while a session is IDLE or FINISHED — changing the
// provider/model/mode out from under a RUNNING or WAITING_FOR_CONFIRMATION
// run would desync the model call from the classifier/permission checks
// already in flight for it.
export function updateSessionSettings(
  sessionId: string,
  changes: { mode?: "basic" | "ask" | "dangerous"; provider?: string; model?: string }
): Session {
  const current = getSession(sessionId);
  if (!current) throw new Error(`Unknown session ${sessionId}`);
  if (current.status === "RUNNING" || current.status === "WAITING_FOR_CONFIRMATION") {
    throw new Error(`Cannot change settings while session is ${current.status}`);
  }
  const now = new Date().toISOString();
  db.query("UPDATE sessions SET mode = ?, provider = ?, model = ?, updated_at = ? WHERE id = ?").run(
    changes.mode ?? current.mode,
    changes.provider ?? current.provider,
    changes.model ?? current.model,
    now,
    sessionId
  );
  return getSession(sessionId)!;
}
