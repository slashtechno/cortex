import { Database } from "bun:sqlite";
import { copyFileSync, existsSync, renameSync, rmSync } from "node:fs";

// Self-healing for corruption class observed in practice: a runaway
// generation loop fired several thousand rapid appendEvent() writes, and
// under Docker Desktop's bind-mount filesystem (gRPC-FUSE/VirtioFS on
// macOS) that write pressure against a WAL-mode db produced real on-disk
// corruption — every subsequent write then threw SQLITE_CORRUPT, which
// unwound runLoop before it could ever set the session to ERROR (see
// loop.ts's catch block: its own appendEvent(..., "error") is a write too,
// and a corrupt db fails that write exactly the same way).
//
// Recovery here means recovery, not "delete and start over": it shells out
// to the sqlite3 CLI's `.recover` — a page-by-page walk that salvages every
// row it can still read, even from a file bun:sqlite's own driver refuses
// to open — rebuilds a fresh file from that output, and only falls back to
// quarantine-and-start-fresh if the salvage itself fails. The corrupt
// original is always preserved on disk either way; this never deletes data
// itself, it just doesn't let a broken file block the app from starting.
// `thorough` picks between two very different costs. The boot-time gate
// (recoverIfCorrupt below) runs on EVERY process start, healthy or not, so
// it defaults to `quick_check` — it skips integrity_check's extra index and
// foreign-key cross-verification, but still walks every page and catches
// the actual failure mode this exists for (page-level/structural damage
// from torn writes), at a fraction of the I/O cost. Verifying a freshly
// rebuilt file after recovery (salvageViaRecoverCli below) is a rare,
// already-slow path where thoroughness is worth the extra cost, so that
// call site asks for the full `integrity_check` instead.
function isHealthy(dbPath: string, thorough = false): boolean {
  try {
    const check = new Database(dbPath, { readonly: true });
    try {
      const pragma = thorough ? "integrity_check" : "quick_check";
      const rows = check.query<Record<string, string>, []>(`PRAGMA ${pragma}(1)`).all();
      return rows.length === 1 && rows[0][pragma] === "ok";
    } finally {
      check.close();
    }
  } catch (err) {
    // Any failure to open/query counts as unhealthy (including a genuine
    // SQLITE_CORRUPT) — logged so a transient cause (a lock/permission
    // error, say) is at least distinguishable after the fact from a real
    // corruption, even though both trigger the same recovery attempt below.
    console.error(`[db] health check on ${dbPath} failed:`, err);
    return false;
  }
}

function runSqliteCli(args: string[], stdin?: string): string {
  const proc = Bun.spawnSync(["sqlite3", ...args], {
    stdin: stdin === undefined ? undefined : Buffer.from(stdin),
    stdout: "pipe",
    stderr: "pipe",
  });
  if (!proc.success) throw new Error(`sqlite3 ${args.join(" ")} failed: ${proc.stderr.toString()}`);
  return proc.stdout.toString();
}

// `.recover` walks pages directly and emits INSERTs for every row it can
// still place into a table matching the live schema — including rows
// events_fts's own shadow tables would otherwise choke on, since those are
// exactly the kind of high-churn structure most likely to be the actual
// corruption site. Deliberately does NOT try to salvage events_fts itself:
// it's a derived search index (populated alongside `events`, see
// db/schema.sql), so the correct outcome for it is "gone, migrate()
// recreates it empty" rather than trusting whatever `.recover` reconstructs
// from a shadow table that may itself be the damaged part. A stale/missing
// search index is a search-quality inconvenience, not data loss.
function salvageViaRecoverCli(dbPath: string, tmpPath: string): void {
  const recoverSql = runSqliteCli([dbPath, ".recover"]);
  runSqliteCli([tmpPath], recoverSql);

  const rebuilt = new Database(tmpPath);
  try {
    // lost_and_found: rows .recover could read but not confidently place in
    // a real table (ambiguous field counts from unrelated pages) — dropped
    // rather than guessed into place. events_fts: dropped and left for
    // migrate() to recreate empty, per the comment above.
    rebuilt.exec("DROP TABLE IF EXISTS lost_and_found; DROP TABLE IF EXISTS events_fts;");
  } finally {
    rebuilt.close();
  }
  // Reuses the same check-and-compare logic isHealthy() already has, just
  // asking for the thorough variant — this runs once, on the freshly
  // rebuilt file, not on every boot, so the extra cost is worth paying here.
  if (!isHealthy(tmpPath, true)) {
    throw new Error("recovered database still fails integrity_check");
  }
}

function discardSidecarFiles(dbPath: string): void {
  rmSync(`${dbPath}-wal`, { force: true });
  rmSync(`${dbPath}-shm`, { force: true });
}

// Runs before client.ts opens its persistent connection.
export function recoverIfCorrupt(dbPath: string): void {
  if (!existsSync(dbPath)) return; // fresh install — nothing to check
  if (isHealthy(dbPath)) return;

  console.error(`[db] ${dbPath} failed integrity_check — attempting automatic recovery.`);
  const backupPath = `${dbPath}.corrupt-backup-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  copyFileSync(dbPath, backupPath);

  const tmpPath = `${dbPath}.recovering.tmp`;
  rmSync(tmpPath, { force: true });
  try {
    salvageViaRecoverCli(dbPath, tmpPath);
    // rename() atomically replaces dbPath in one filesystem operation on
    // POSIX (same filesystem) — deliberately NOT rmSync(dbPath) followed by
    // renameSync(tmpPath, dbPath): that ordering has a window, if the
    // process dies between the two calls, where dbPath doesn't exist at
    // all. The next boot's existsSync(dbPath) check would then read that as
    // "fresh install" and silently start empty, discarding the
    // already-fully-recovered data sitting untouched in tmpPath.
    renameSync(tmpPath, dbPath);
    discardSidecarFiles(dbPath);
    console.error(
      `[db] Recovery succeeded via sqlite3 .recover — session history preserved. ` +
        `Original corrupt file kept at ${backupPath}. The full-text search index was dropped and will rebuild empty; ` +
        `migrate() recreates it, but past messages won't be findable via search until re-indexed.`,
    );
  } catch (err) {
    rmSync(tmpPath, { force: true });
    // Salvage genuinely failed (missing sqlite3 binary, file too damaged to
    // walk at all, etc.) — starting corrupt is not an option (every write
    // would keep throwing and wedge every session, not just the ones that
    // used to exist), so fall back to the one thing guaranteed to work.
    // This is the ONLY path that loses data, and only when recovery itself
    // was impossible, not as the default outcome.
    rmSync(dbPath, { force: true });
    discardSidecarFiles(dbPath);
    console.error(
      `[db] Automatic recovery failed (${err instanceof Error ? err.message : String(err)}) — ` +
        `starting a fresh empty database as a last resort. All session history was lost. ` +
        `The corrupt file is preserved at ${backupPath} in case manual recovery is still possible.`,
    );
  }
}
