import { Database } from "bun:sqlite";
import { copyFileSync, existsSync, renameSync, rmSync } from "node:fs";

// Guards against real on-disk corruption seen under Docker Desktop's bind-mount
// filesystem (gRPC-FUSE/VirtioFS) when a runaway loop fires rapid WAL writes;
// once SQLITE_CORRUPT hits, even the error-path appendEvent() write fails the
// same way, so recovery has to happen before client.ts opens its connection.
// Salvages via the sqlite3 CLI rather than deleting; the corrupt original is
// always preserved on disk. `thorough=false` (quick_check) is for the boot-time
// gate that runs on every start; `thorough=true` (integrity_check) is only for
// verifying a freshly rebuilt file, a rare already-slow path.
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
    // Any open/query failure counts as unhealthy; logged so a transient cause
    // is distinguishable from real corruption after the fact.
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

// `.recover` walks pages directly, salvaging rows into tables matching the live
// schema. Deliberately skips events_fts: it's a derived search index that may
// itself be the damaged shadow table, so the correct outcome is "gone, the
// migration that runs right after this recreates it empty" rather than
// trusting a reconstruction from it.
function salvageViaRecoverCli(dbPath: string, tmpPath: string): void {
  const recoverSql = runSqliteCli([dbPath, ".recover"]);
  runSqliteCli([tmpPath], recoverSql);

  const rebuilt = new Database(tmpPath);
  try {
    // lost_and_found holds rows .recover couldn't confidently place in a real table.
    rebuilt.exec("DROP TABLE IF EXISTS lost_and_found; DROP TABLE IF EXISTS events_fts;");
  } finally {
    rebuilt.close();
  }
  if (!isHealthy(tmpPath, true)) {
    throw new Error("recovered database still fails integrity_check");
  }
}

function discardSidecarFiles(dbPath: string): void {
  rmSync(`${dbPath}-wal`, { force: true });
  rmSync(`${dbPath}-shm`, { force: true });
}

export function recoverIfCorrupt(dbPath: string): void {
  if (!existsSync(dbPath)) return;
  if (isHealthy(dbPath)) return;

  console.error(`[db] ${dbPath} failed integrity_check — attempting automatic recovery.`);
  const backupPath = `${dbPath}.corrupt-backup-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  copyFileSync(dbPath, backupPath);

  const tmpPath = `${dbPath}.recovering.tmp`;
  rmSync(tmpPath, { force: true });
  try {
    salvageViaRecoverCli(dbPath, tmpPath);
    // Atomic rename, not rmSync+renameSync: a crash between those two calls would
    // leave dbPath missing, and the next boot would read that as "fresh install"
    // and silently discard the recovered data sitting in tmpPath.
    renameSync(tmpPath, dbPath);
    discardSidecarFiles(dbPath);
    console.error(
      `[db] Recovery succeeded via sqlite3 .recover — session history preserved. ` +
        `Original corrupt file kept at ${backupPath}. The full-text search index was dropped and will rebuild empty; ` +
        `the migration that runs on every boot recreates it, but past messages won't be findable via search until re-indexed.`,
    );
  } catch (err) {
    rmSync(tmpPath, { force: true });
    // Only reached if salvage itself failed; starting corrupt isn't an option since
    // every write would keep throwing, so this is the only path that loses data.
    rmSync(dbPath, { force: true });
    discardSidecarFiles(dbPath);
    console.error(
      `[db] Automatic recovery failed (${err instanceof Error ? err.message : String(err)}) — ` +
        `starting a fresh empty database as a last resort. All session history was lost. ` +
        `The corrupt file is preserved at ${backupPath} in case manual recovery is still possible.`,
    );
  }
}
