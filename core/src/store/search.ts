// Chat search: an FTS5 index of user messages and final replies that triggers keep in step with the log.
import type { Database } from "bun:sqlite";
import type { ChatHit } from "@cortex/shared";
import { matchQuery } from "./notes.ts";

export function createSearchRows(db: Database) {
  return {
    /** Best matches first, each with a short snippet; `[` and `]` mark the matched words. */
    searchChats(query: string, limit = 10): ChatHit[] {
      const match = matchQuery(query);
      if (!match) return [];
      return db
        .query<{ task_id: string; title: string; seq: number; role: "user" | "assistant"; snippet: string }, [string, number]>(
          `SELECT d.task_id, t.title, d.seq, d.role, snippet(chat_fts, 0, '[', ']', '…', 16) AS snippet
           FROM chat_fts JOIN chat_docs d ON d.id = chat_fts.rowid JOIN tasks t ON t.id = d.task_id
           WHERE chat_fts MATCH ? ORDER BY bm25(chat_fts) LIMIT ?`,
        )
        .all(match, limit)
        .map((r) => ({ taskId: r.task_id, taskTitle: r.title, seq: r.seq, role: r.role, snippet: r.snippet }));
    },
  };
}
