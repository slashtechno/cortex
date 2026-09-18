import { db } from "./client.ts";
import type { Event, EventPayload, EventRow } from "@cortex/shared";
import { deleteSessionFile } from "../sessionData/store.ts";
import { scrubText, scrubValue } from "../security/scrubSecrets.ts";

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

// Scrubs a durable payload's free-text fields against every vault secret before it ever reaches
// the events table (TEMP_REFACTOR_DUMP.md section 9.5 item 1). Scoped to the payload shapes that
// can carry model/skill-produced prose or arbitrary tool output — assistant.delta/
// assistant.reasoning_delta are deliberately excluded (they fire once per streaming chunk; a full
// vault scan on each would be the hot-path cost this phase explicitly avoids) and are scrubbed
// only once, on the durable assistant.message/assistant.reasoning event the turn ends with.
// secret.leak_blocked/secret.used are excluded too — their payloads only ever carry secret NAMES,
// so scrubbing them is pointless and (if a name happened to collide with a value) could recurse.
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

// Allocates `seq` and inserts inside one immediate transaction, so two
// concurrent appends for the same session can't race the same seq number.
export function appendEvent(sessionId: string, payload: EventPayload): Event {
  const ts = new Date().toISOString();
  const { payload: scrubbed, leakedNames } = scrubPayload(payload);
  const runImmediate = db.transaction(() => {
    const { next } = db
      .query<{ next: number }, [string]>(
        "SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM events WHERE session_id = ?"
      )
      .get(sessionId)!;
    db.query(
      "INSERT INTO events (session_id, seq, type, payload, ts) VALUES (?, ?, ?, ?, ?)"
    ).run(sessionId, next, scrubbed.type, JSON.stringify(scrubbed), ts);
    const text = indexableText(scrubbed);
    if (text) {
      db.query("INSERT INTO events_fts (session_id, seq, text) VALUES (?, ?, ?)").run(sessionId, next, text);
    }
    return next;
  }).immediate; // BEGIN IMMEDIATE variant — call once, don't also call the base tx
  const seq = runImmediate();
  // Separate, non-nested append — safe from recursing into scrubPayload's own redaction since
  // this payload carries secret NAMES only (see scrubPayload's comment above).
  if (leakedNames.length > 0) {
    appendEvent(sessionId, { type: "secret.leak_blocked", names: leakedNames });
  }
  return { sessionId, seq, ts, payload: scrubbed };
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

  // events_fts_cleanup (see the schema migration) fires per row deleted here — no separate FTS
  // cleanup call to keep in sync with this one.
  db.query("DELETE FROM events WHERE session_id = ? AND seq > ?").run(sessionId, seq);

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

export interface SecretUsageEntry {
  sessionId: string;
  ts: string;
  skill: string;
}

// Across ALL sessions, most recent first — the Vault page's per-key "used by" list
// (routes/vault.ts). Filtered by key name in JS rather than via json_extract: this codebase has
// no existing json_extract usage to match, and a personal instance's event volume makes a plain
// scan of type='secret.used' rows cheap enough that introducing a new SQL idiom isn't worth it
// for this phase.
export function getSecretUsageEvents(name: string, limit = 50): SecretUsageEntry[] {
  const rows = db
    .query<{ session_id: string; ts: string; payload: string }, []>(
      "SELECT session_id, ts, payload FROM events WHERE type = 'secret.used' ORDER BY ts DESC"
    )
    .all();
  const out: SecretUsageEntry[] = [];
  for (const row of rows) {
    const payload = JSON.parse(row.payload) as { name: string; skill: string };
    if (payload.name === name) {
      out.push({ sessionId: row.session_id, ts: row.ts, skill: payload.skill });
      if (out.length >= limit) break;
    }
  }
  return out;
}

export function latestSeq(sessionId: string): number {
  const { seq } = db
    .query<{ seq: number }, [string]>(
      "SELECT COALESCE(MAX(seq), 0) AS seq FROM events WHERE session_id = ?"
    )
    .get(sessionId)!;
  return seq;
}
