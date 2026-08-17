import { Database } from "bun:sqlite";
import { recoverIfCorrupt } from "./recover.ts";
import { runMigrations } from "./migrate.ts";
import { repoPath } from "../config/paths.ts";

const DB_PATH = process.env.CORTEX_DB_PATH ?? repoPath("data/cortex.db");

recoverIfCorrupt(DB_PATH);
// Runs BEFORE the connection below opens the file — dbmate operates on the
// file directly via its own process, so schema changes need to land while
// nothing here holds it open, same ordering reason recoverIfCorrupt runs first.
runMigrations(DB_PATH);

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
