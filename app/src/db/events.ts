import { db } from "./client.ts";
import type { Event, EventPayload, EventRow } from "@cortex/shared";
import { deleteSessionFile, pdfTextPath } from "../sessionData/store.ts";
import { scrubText, scrubValue } from "../security/scrubSecrets.ts";

function rowToEvent(row: EventRow): Event {
  return {
    sessionId: row.session_id,
    seq: row.seq,
    ts: row.ts,
    payload: JSON.parse(row.payload) as EventPayload,
  };
}

// Only message text is indexed for search_chats; tool calls, results and approvals are structured data.
function indexableText(payload: EventPayload): string | null {
  if (payload.type === "user.message" || payload.type === "assistant.message") return payload.text;
  return null;
}

// Redacts vault secrets from the free-text fields of payloads that can carry model or tool prose.
// Deltas are skipped (a vault scan per chunk is too costly) and scrubbed once on the final
// assistant.message/assistant.reasoning. secret.* payloads hold names only.
function scrubPayload(payload: EventPayload): { payload: EventPayload; leakedNames: string[] } {
  switch (payload.type) {
    case "tool.result": {
      const { value, leakedNames } = scrubValue(payload.result);
      return { payload: { ...payload, result: value }, leakedNames };
    }
    case "assistant.message":
    case "assistant.reasoning": {
      const { text, leakedNames } = scrubText(payload.text);
      return { payload: { ...payload, text }, leakedNames };
    }
    case "artifact": {
      if (payload.content == null) return { payload, leakedNames: [] };
      const { text, leakedNames } = scrubText(payload.content);
      return { payload: { ...payload, content: text }, leakedNames };
    }
    default:
      return { payload, leakedNames: [] };
  }
}

function insertEvent(sessionId: string, payload: EventPayload, ts: string, seq: number): void {
  db.query("INSERT INTO events (session_id, seq, type, payload, ts) VALUES (?, ?, ?, ?, ?)").run(
    sessionId,
    seq,
    payload.type,
    JSON.stringify(payload),
    ts
  );
  const text = indexableText(payload);
  if (text) db.query("INSERT INTO events_fts (session_id, seq, text) VALUES (?, ?, ?)").run(sessionId, seq, text);
}

// The single durable-write path. Allocates `seq` and inserts in one immediate transaction so
// concurrent appends cannot race the same seq.
export function appendEvent(sessionId: string, payload: EventPayload): Event {
  const ts = new Date().toISOString();
  const { payload: scrubbed, leakedNames } = scrubPayload(payload);
  const runImmediate = db.transaction(() => {
    const { next } = db
      .query<{ next: number }, [string]>(
        "SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM events WHERE session_id = ?"
      )
      .get(sessionId)!;
    insertEvent(sessionId, scrubbed, ts, next);
    return next;
  }).immediate;
  const seq = runImmediate();
  // Separate append: secret.leak_blocked carries names only, so it cannot recurse into scrubbing.
  if (leakedNames.length > 0) {
    appendEvent(sessionId, { type: "secret.leak_blocked", names: leakedNames });
  }
  return { sessionId, seq, ts, payload: scrubbed };
}

// `seq` is the last event to keep. Replaces the discarded rows with one history.truncated event at a
// seq above them, so seq numbers are never reused and every open viewer drops what it still holds.
// Also deletes upload files referenced by the discarded user.message events. keepRelPaths protects
// files an edit re-attaches to its replacement message.
export async function truncateEventsAfter(
  sessionId: string,
  seq: number,
  opts?: { keepRelPaths?: string[] }
): Promise<void> {
  const keep = new Set(opts?.keepRelPaths ?? []);
  const oldMax = latestSeq(sessionId);
  if (seq >= oldMax) return;
  const removed = db
    .query<EventRow, [string, number]>("SELECT * FROM events WHERE session_id = ? AND seq > ?")
    .all(sessionId, seq)
    .map(rowToEvent);

  db.transaction(() => {
    db.query("DELETE FROM events WHERE session_id = ? AND seq > ?").run(sessionId, seq);
    insertEvent(sessionId, { type: "history.truncated", afterSeq: seq }, new Date().toISOString(), oldMax + 1);
  }).immediate();

  const relPaths = removed
    .flatMap((e) =>
      e.payload.type === "user.message"
        ? (e.payload.attachments ?? []).flatMap((a) => (a.kind === "pdf" ? [a.relPath, pdfTextPath(a.relPath)] : [a.relPath]))
        : []
    )
    .filter((relPath) => !keep.has(relPath));
  await Promise.all(relPaths.map((relPath) => deleteSessionFile(sessionId, relPath)));
}

// Deltas only serve SSE replay of an in-flight stream; once the turn's assistant.message lands
// they are dead weight, so they are deleted turn by turn.
export function deleteDeltaRange(sessionId: string, fromSeq: number, toSeq: number): void {
  if (fromSeq > toSeq) return;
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

export interface SecretUsageEntry {
  sessionId: string;
  ts: string;
  skill: string;
}

// Across all sessions, most recent first: the Vault page's per-key "used by" list.
export function getSecretUsageEvents(name: string, limit = 50): SecretUsageEntry[] {
  return db
    .query<{ session_id: string; ts: string; skill: string }, [string, number]>(
      `SELECT session_id, ts, json_extract(payload, '$.skill') AS skill FROM events
       WHERE type = 'secret.used' AND json_extract(payload, '$.name') = ? ORDER BY ts DESC LIMIT ?`
    )
    .all(name, limit)
    .map((r) => ({ sessionId: r.session_id, ts: r.ts, skill: r.skill }));
}

// The seq of the user.message a POST with this requestId already stored, if any.
export function findUserMessageByRequestId(sessionId: string, requestId: string): number | null {
  const row = db
    .query<{ seq: number }, [string, string]>(
      `SELECT seq FROM events WHERE session_id = ? AND type = 'user.message'
       AND json_extract(payload, '$.requestId') = ? LIMIT 1`
    )
    .get(sessionId, requestId);
  return row?.seq ?? null;
}

// Calls the log shows starting but never finishing.
export function openToolCallIds(sessionId: string): string[] {
  return db
    .query<{ call_id: string }, [string, string]>(
      `SELECT json_extract(payload, '$.callId') AS call_id FROM events
       WHERE session_id = ? AND type = 'tool.call' AND json_extract(payload, '$.callId') NOT IN
         (SELECT json_extract(payload, '$.callId') FROM events WHERE session_id = ? AND type = 'tool.result')`
    )
    .all(sessionId, sessionId)
    .map((r) => r.call_id);
}

// The latest event a person caused: a message they typed or an approval they decided. Scheduler,
// heartbeat and continuation messages are not human input.
export function latestHumanInputSeq(sessionId: string): number {
  const { seq } = db
    .query<{ seq: number }, [string]>(
      `SELECT COALESCE(MAX(seq), 0) AS seq FROM events WHERE session_id = ? AND
         ((type = 'user.message' AND COALESCE(json_extract(payload, '$.source'), 'user') = 'user') OR type = 'approval.decided')`
    )
    .get(sessionId)!;
  return seq;
}

export function latestSeq(sessionId: string): number {
  const { seq } = db
    .query<{ seq: number }, [string]>(
      "SELECT COALESCE(MAX(seq), 0) AS seq FROM events WHERE session_id = ?"
    )
    .get(sessionId)!;
  return seq;
}
