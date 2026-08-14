import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DB_PATH = process.env.CORTEX_DB_PATH ?? "data/cortex.db";

// Single persistent connection for the process lifetime — single-writer
// discipline: only this process's app code ever opens this file for write.
export const db = new Database(DB_PATH, { create: true });
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");

export function migrate(): void {
  const schemaPath = join(dirname(fileURLToPath(import.meta.url)), "schema.sql");
  const schema = readFileSync(schemaPath, "utf-8");
  db.exec(schema);
  addColumnIfMissing();
}

// schema.sql only runs CREATE TABLE IF NOT EXISTS, so a column added there
// after a database already exists needs its own idempotent ALTER — no
// migration-numbering system exists yet (see FUTURE.md), so this stays a
// short, explicit list rather than a framework for one column.
function addColumnIfMissing(): void {
  const sessionColumns = db.query<{ name: string }, []>("PRAGMA table_info(sessions)").all();
  if (!sessionColumns.some((c) => c.name === "real_browser_enabled")) {
    db.exec("ALTER TABLE sessions ADD COLUMN real_browser_enabled INTEGER NOT NULL DEFAULT 0");
  }
  if (!sessionColumns.some((c) => c.name === "heartbeat_enabled")) {
    db.exec("ALTER TABLE sessions ADD COLUMN heartbeat_enabled INTEGER NOT NULL DEFAULT 0");
    db.exec("ALTER TABLE sessions ADD COLUMN heartbeat_interval_minutes INTEGER NOT NULL DEFAULT 30");
    db.exec("ALTER TABLE sessions ADD COLUMN heartbeat_last_fired_at TEXT");
  }
  const jobColumns = db.query<{ name: string }, []>("PRAGMA table_info(jobs)").all();
  if (!jobColumns.some((c) => c.name === "mode")) {
    db.exec("ALTER TABLE jobs ADD COLUMN mode TEXT NOT NULL DEFAULT 'basic'");
  }
}
