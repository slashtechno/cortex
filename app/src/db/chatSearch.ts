// Full-text search over chat history. chat_fts is derived from each chat's view when it settles; it can be
// rebuilt from the run store at any time and is never read as the record.
import type { ChatItem } from "@cortex/shared";
import { db } from "./client.ts";
import { getSession } from "./sessions.ts";

// Created here rather than in a migration: a derived index that recovery may drop comes back on the next boot.
db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS chat_fts USING fts5(
  session_id UNINDEXED, role UNINDEXED, text, tokenize = 'porter unicode61'
)`);

export interface ChatSearchResult {
  sessionId: string;
  sessionTitle: string | null;
  snippet: string;
}

// FTS5 treats *, ", -, AND/OR/NOT as operators, so the query becomes an OR of quoted phrases.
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
    .query<{ session_id: string; snippet: string }, [string, number]>(
      `SELECT session_id, snippet(chat_fts, 2, '[', ']', '…', 12) AS snippet
       FROM chat_fts WHERE chat_fts MATCH ? ORDER BY bm25(chat_fts) LIMIT ?`
    )
    .all(match, limit);
  return rows.map((r) => ({ sessionId: r.session_id, sessionTitle: getSession(r.session_id)?.title ?? null, snippet: r.snippet }));
}

// Replaces one chat's rows with its user and assistant text.
export function reindexChat(sessionId: string, items: ChatItem[]): void {
  const rows = items.flatMap((i) =>
    (i.kind === "user" && !i.source) || i.kind === "assistant" ? [{ role: i.kind, text: i.text }] : []
  );
  const write = db.transaction(() => {
    db.query("DELETE FROM chat_fts WHERE session_id = ?").run(sessionId);
    const insert = db.query("INSERT INTO chat_fts (session_id, role, text) VALUES (?, ?, ?)");
    for (const r of rows) if (r.text.trim()) insert.run(sessionId, r.role, r.text);
  });
  write();
}

