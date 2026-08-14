// Full-text search over every session's chat history, backed by the
// events_fts virtual table (schema.sql) kept in sync by appendEvent
// (events.ts). Real tokenized/ranked search — not a LIKE scan — using
// SQLite's built-in FTS5 module (bundled in Bun's sqlite, no dependency).
import { db } from "./client.ts";
import { getSession } from "./sessions.ts";

export interface ChatSearchResult {
  sessionId: string;
  sessionTitle: string | null;
  seq: number;
  snippet: string;
}

// User-supplied query text isn't safe to hand straight to MATCH — FTS5's
// query syntax treats *, ", -, AND/OR/NOT etc. as operators, so a query
// containing them can throw a syntax error or silently mean something the
// user didn't intend. Reducing to an OR of quoted plain-word phrases keeps
// every character except the quote itself inert.
function buildMatchQuery(raw: string): string | null {
  const tokens = raw
    .split(/\s+/)
    .map((t) => t.replace(/"/g, "").trim())
    .filter(Boolean)
    .slice(0, 12);
  if (tokens.length === 0) return null;
  return tokens.map((t) => `"${t}"`).join(" OR ");
}

export function searchChats(query: string, limit = 20): ChatSearchResult[] {
  const match = buildMatchQuery(query);
  if (!match) return [];
  const rows = db
    .query<{ session_id: string; seq: number; snippet: string }, [string, number]>(
      `SELECT session_id, seq, snippet(events_fts, 2, '[', ']', '…', 12) AS snippet
       FROM events_fts WHERE events_fts MATCH ? ORDER BY bm25(events_fts) LIMIT ?`
    )
    .all(match, limit);
  return rows.map((r) => ({
    sessionId: r.session_id,
    sessionTitle: getSession(r.session_id)?.title ?? null,
    seq: r.seq,
    snippet: r.snippet,
  }));
}
