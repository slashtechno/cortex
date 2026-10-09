import { Database } from "bun:sqlite";
import { copyFileSync, existsSync, renameSync, rmSync } from "node:fs";

// Detects on-disk corruption (seen under Docker Desktop bind mounts) before client.ts opens its
// connection; once SQLITE_CORRUPT hits, no later write can record what happened.
// quick_check is the cheap boot gate; integrity_check (`thorough`) verifies a rebuilt file.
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
    // Any open/query failure counts as unhealthy; logged to tell a transient cause from corruption.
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

// `.recover` walks pages directly and salvages rows. The chat_fts index is dropped: it is derived
// and may be the damaged table; chatSearch.ts recreates it empty and it refills as chats settle.
function salvageViaRecoverCli(dbPath: string, tmpPath: string): void {
  const recoverSql = runSqliteCli([dbPath, ".recover"]);
  runSqliteCli([tmpPath], recoverSql);

  const rebuilt = new Database(tmpPath);
  try {
    // lost_and_found holds rows .recover could not place in a real table.
    rebuilt.exec("DROP TABLE IF EXISTS lost_and_found; DROP TABLE IF EXISTS chat_fts;");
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
    // Rename over dbPath directly: removing it first and crashing would read as a fresh install next boot.
    renameSync(tmpPath, dbPath);
    discardSidecarFiles(dbPath);
    console.error(
      `[db] Recovery succeeded via sqlite3 .recover — session history preserved. ` +
        `Original corrupt file kept at ${backupPath}. The full-text search index was dropped and will rebuild empty; ` +
        `the migration that runs on every boot recreates it, but past messages won't be findable via search until re-indexed.`,
    );
  } catch (err) {
    rmSync(tmpPath, { force: true });
    // Salvage failed. Starting on the corrupt file would fail every write, so this path loses data.
    rmSync(dbPath, { force: true });
    discardSidecarFiles(dbPath);
    console.error(
      `[db] Automatic recovery failed (${err instanceof Error ? err.message : String(err)}) — ` +
        `starting a fresh empty database as a last resort. All session history was lost. ` +
        `The corrupt file is preserved at ${backupPath} in case manual recovery is still possible.`,
    );
  }
}
