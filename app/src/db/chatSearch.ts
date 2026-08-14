// Full-text search over chat history via the events_fts virtual table (FTS5),
// kept in sync by appendEvent.
import { db } from "./client.ts";
import { getSession } from "./sessions.ts";

export interface ChatSearchResult {
  sessionId: string;
  sessionTitle: string | null;
  seq: number;
  snippet: string;
}

// Raw query text isn't safe for MATCH — FTS5 treats *, ", -, AND/OR/NOT as
// operators — so this reduces to an OR of quoted plain-word phrases, keeping
// everything but the quote character inert.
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
