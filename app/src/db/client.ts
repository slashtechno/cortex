import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { recoverIfCorrupt } from "./recover.ts";

const DB_PATH = process.env.CORTEX_DB_PATH ?? "data/cortex.db";

recoverIfCorrupt(DB_PATH);

// Single persistent connection for the process lifetime — single-writer discipline.
export const db = new Database(DB_PATH, { create: true });
// DELETE, not WAL: WAL's shared-memory mmap coordination doesn't survive Docker
// Desktop's bind-mount layer (gRPC-FUSE/VirtioFS) reliably and corrupted the db in
// production; DELETE's only dependency is POSIX advisory locking, which does
// survive it. Uses db.query() (not exec()) to verify the switch actually took,
// since a silently failed switch would leave WAL active with no error anywhere.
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

// schema.sql only runs CREATE TABLE IF NOT EXISTS, so columns added after a
// database already exists need their own idempotent ALTER here.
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
  if (!jobColumns.some((c) => c.name === "run_once")) {
    db.exec("ALTER TABLE jobs ADD COLUMN run_once INTEGER NOT NULL DEFAULT 0");
  }
  const skillColumns = db.query<{ name: string }, []>("PRAGMA table_info(skills)").all();
  if (!skillColumns.some((c) => c.name === "optional_secrets")) {
    db.exec("ALTER TABLE skills ADD COLUMN optional_secrets TEXT NOT NULL DEFAULT '[]'");
  }
}
