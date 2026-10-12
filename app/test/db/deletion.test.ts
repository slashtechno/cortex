// Every column that points at a chat, project or job either has a foreign key or is cleaned by deleteChat/deleteProject.
// A new table with such a column fails here until someone decides what happens to its rows when the chat is deleted.
import { expect, test } from "bun:test";
import { db } from "../../src/db/client.ts";

const POINTERS = new Set(["session_id", "project_id", "job_id", "conversation_id", "target_session_id"]);

// "table.column": what removes or unlinks the rows.
const HANDLED: Record<string, string> = {
  "chat_fts.session_id": "deleteChat removes the chat's search rows",
  "events_fts.session_id": "a trigger on events removes them",
  "apps.session_id": "deleteChat clears the link; the app keeps running",
  "jobs.target_session_id": "deleteChat deletes the heartbeat job aimed at the chat",
  "jobs.project_id": "deleteProject deletes the project's jobs",
  "secret_uses.session_id": "an audit log; it outlives the chat on purpose",
  "sessions.conversation_id": "deleteChat deletes the conversation from the run store",
};

test("every pointer column has a foreign key or a stated way of being cleaned", () => {
  const tables = db.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all();
  const unhandled: string[] = [];
  for (const { name } of tables) {
    if (/^(chat_fts|events_fts)_/.test(name)) continue;
    const foreign = new Set(db.query<{ from: string }, []>(`PRAGMA foreign_key_list("${name}")`).all().map((f) => f.from));
    for (const col of db.query<{ name: string }, []>(`PRAGMA table_info("${name}")`).all()) {
      if (POINTERS.has(col.name) && !foreign.has(col.name) && !HANDLED[`${name}.${col.name}`]) unhandled.push(`${name}.${col.name}`);
    }
  }
  expect(unhandled).toEqual([]);
});

test("the foreign keys that cascade or clear are the ones the delete code relies on", () => {
  const rule = (table: string, column: string) =>
    db.query<{ from: string; on_delete: string }, []>(`PRAGMA foreign_key_list("${table}")`).all().find((f) => f.from === column)?.on_delete;
  expect(rule("events", "session_id")).toBe("CASCADE");
  expect(rule("processes", "session_id")).toBe("CASCADE");
  expect(rule("memory", "project_id")).toBe("CASCADE");
  expect(rule("sessions", "job_id")).toBe("SET NULL");
  expect(rule("sessions", "project_id")).toBe("SET NULL");
});
