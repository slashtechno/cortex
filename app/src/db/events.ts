import { db } from "./client.ts";
import type { Event, EventPayload, EventRow } from "@cortex/shared";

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
