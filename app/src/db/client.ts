import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { recoverIfCorrupt } from "./recover.ts";
import { runMigrations } from "./migrate.ts";
import { dataPath } from "../config/paths.ts";

const DB_PATH = dataPath("cortex.db");

mkdirSync(dirname(DB_PATH), { recursive: true });

// Both run before the connection opens: dbmate works on the file directly and recovery may replace it.
recoverIfCorrupt(DB_PATH);
runMigrations(DB_PATH);

// One connection for the process lifetime: single-writer discipline.
export const db = new Database(DB_PATH, { create: true });
// DELETE, not WAL: WAL's shared-memory mmap does not survive Docker Desktop bind mounts and corrupted
// the db in production. db.query() (not exec()) verifies the switch took.
const journalMode = db.query<{ journal_mode: string }, []>("PRAGMA journal_mode = DELETE;").get();
if (journalMode?.journal_mode !== "delete") {
  console.error(
    `[db] PRAGMA journal_mode = DELETE did not take effect (reports "${journalMode?.journal_mode}") — ` +
      `another connection may still have ${DB_PATH} open, so the bind-mount corruption risk is not mitigated.`
  );
}
db.exec("PRAGMA foreign_keys = ON;");
