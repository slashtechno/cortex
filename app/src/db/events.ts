import { db } from "./client.ts";
import type { Event, EventPayload, EventRow } from "@cortex/shared";
import { deleteSessionFile } from "../sessionData/store.ts";

function rowToEvent(row: EventRow): Event {
  return {
    sessionId: row.session_id,
    seq: row.seq,
    ts: row.ts,
    payload: JSON.parse(row.payload) as EventPayload,
  };
}

// Only these carry text worth finding via search_chats (tools/chatSearch.ts)
// — tool calls/results, approvals, etc. are structured data, not prose.
function indexableText(payload: EventPayload): string | null {
  if (payload.type === "user.message" || payload.type === "assistant.message") return payload.text;
  return null;
}

// Allocates `seq` and inserts inside one immediate transaction, so two
// concurrent appends for the same session can't race the same seq number.
export function appendEvent(sessionId: string, payload: EventPayload): Event {
  const ts = new Date().toISOString();
  const runImmediate = db.transaction(() => {
    const { next } = db
      .query<{ next: number }, [string]>(
        "SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM events WHERE session_id = ?"
      )
      .get(sessionId)!;
    db.query(
      "INSERT INTO events (session_id, seq, type, payload, ts) VALUES (?, ?, ?, ?, ?)"
    ).run(sessionId, next, payload.type, JSON.stringify(payload), ts);
    const text = indexableText(payload);
    if (text) {
      db.query("INSERT INTO events_fts (session_id, seq, text) VALUES (?, ?, ?)").run(sessionId, next, text);
    }
    return next;
  }).immediate; // BEGIN IMMEDIATE variant — call once, don't also call the base tx
  const seq = runImmediate();
  return { sessionId, seq, ts, payload };
}

// Shared by deleteSession (whole-session cleanup, afterSeq: null) and truncateEventsAfter
// (partial cleanup) so the two events_fts DELETEs can't drift apart — events_fts has no FK/
// trigger tying it to events, so nothing else keeps it in sync.
export function deleteFtsRows(sessionId: string, afterSeq: number | null): void {
  if (afterSeq === null) {
    db.query("DELETE FROM events_fts WHERE session_id = ?").run(sessionId);
  } else {
    db.query("DELETE FROM events_fts WHERE session_id = ? AND seq > ?").run(sessionId, afterSeq);
  }
}

// seq means "last event to keep" — matches tailEvents' seq > sinceSeq convention. Used by the
// edit/retry route (routes/chat.ts) to discard a superseded tail before re-running. Also cleans
// up any uploaded-attachment files the discarded user.message events referenced — those live on
// disk under the session dir, not in the events table, so deleting the row alone would leave
// them orphaned until the whole session eventually ages out via retention_days.
//
// keepRelPaths: an edit that replaces the anchor message itself truncates through the anchor
// (so its old row is gone) but re-appends a fresh user.message reusing the SAME attachment
// files — those must survive even though the row that first referenced them didn't.
export async function truncateEventsAfter(
  sessionId: string,
  seq: number,
  opts?: { keepRelPaths?: string[] }
): Promise<void> {
  const keep = new Set(opts?.keepRelPaths ?? []);
  const removed = db
    .query<EventRow, [string, number]>("SELECT * FROM events WHERE session_id = ? AND seq > ?")
    .all(sessionId, seq)
    .map(rowToEvent);

  db.transaction(() => {
    deleteFtsRows(sessionId, seq);
    db.query("DELETE FROM events WHERE session_id = ? AND seq > ?").run(sessionId, seq);
  })();

  const relPaths = removed
    .flatMap((e) => (e.payload.type === "user.message" ? (e.payload.attachments ?? []).map((a) => a.relPath) : []))
    .filter((relPath) => !keep.has(relPath));
  await Promise.all(relPaths.map((relPath) => deleteSessionFile(sessionId, relPath)));
}

// assistant.delta/assistant.reasoning_delta rows exist only so a reconnecting SSE client
// (routes/sse.ts) can replay an in-flight stream — buildMessages() never reads them back once
// the turn's assistant.message/assistant.reasoning has landed. Deleted eagerly, turn by turn,
// rather than left to accumulate — assistant.delta alone was 91% of all event rows in a live DB
// despite being a pure streaming artifact.
export function deleteDeltaRange(sessionId: string, fromSeq: number, toSeq: number): void {
  if (fromSeq > toSeq) return; // no deltas this turn (e.g. reasoning-only or tool-only turn)
  db.query(
    "DELETE FROM events WHERE session_id = ? AND seq BETWEEN ? AND ? " +
      "AND type IN ('assistant.delta', 'assistant.reasoning_delta')"
  ).run(sessionId, fromSeq, toSeq);
}

export function tailEvents(sessionId: string, sinceSeq: number): Event[] {
  const rows = db
    .query<EventRow, [string, number]>(
      "SELECT * FROM events WHERE session_id = ? AND seq > ? ORDER BY seq"
    )
    .all(sessionId, sinceSeq);
  return rows.map(rowToEvent);
}

export function getSnapshot(sessionId: string): Event[] {
  const rows = db
    .query<EventRow, [string]>("SELECT * FROM events WHERE session_id = ? ORDER BY seq")
    .all(sessionId);
  return rows.map(rowToEvent);
}

export function latestSeq(sessionId: string): number {
  const { seq } = db
    .query<{ seq: number }, [string]>(
      "SELECT COALESCE(MAX(seq), 0) AS seq FROM events WHERE session_id = ?"
    )
    .get(sessionId)!;
  return seq;
}
