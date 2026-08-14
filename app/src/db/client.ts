import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { recoverIfCorrupt } from "./recover.ts";

const DB_PATH = process.env.CORTEX_DB_PATH ?? "data/cortex.db";

// Runs before the persistent connection below ever opens the file for real
// use — see recover.ts for why this exists and what it does.
recoverIfCorrupt(DB_PATH);

// Single persistent connection for the process lifetime — single-writer
// discipline: only this process's app code ever opens this file for write.
export const db = new Database(DB_PATH, { create: true });
// DELETE (rollback journal), not WAL: WAL requires shared-memory mmap
// coordination between connections, which doesn't survive Docker Desktop's
// bind-mount translation layer (gRPC-FUSE/VirtioFS) reliably — this
// corrupted the db in production, see
// claude-plans/sqlite-corruption-incident-research.md. DELETE mode's only
// filesystem dependency is POSIX advisory locking, which does survive that
// layer. Cost is readers blocking during a write, acceptable given this
// process already enforces single-writer discipline.
// `PRAGMA journal_mode` reports the resulting mode as a row rather than
// throwing when it can't switch (e.g. another connection still has the file
// open) — db.exec() would silently discard that report, so use db.query()
// and verify it, otherwise a failed switch leaves WAL mode active with no
// error anywhere, quietly reintroducing the corruption risk above.
const journalMode = db.query<{ journal_mode: string }, []>("PRAGMA journal_mode = DELETE;").get();
if (journalMode?.journal_mode !== "delete") {
  console.error(
    `[db] PRAGMA journal_mode = DELETE did not take effect (reports "${journalMode?.journal_mode}") — ` +
      `another connection may still have ${DB_PATH} open. WAL mode is still active, which means the ` +
      `bind-mount corruption risk documented above is NOT actually mitigated.`
  );
}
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
