// Opens cortex.db: migrations by dbmate, then the one connection the process keeps, holding an exclusive lock.
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { resolveBinary } from "dbmate";
import { guardVersion } from "./snapshot.ts";

const MIGRATIONS = join(import.meta.dir, "migrations");

export class DataInUse extends Error {}

const inUse = (path: string) => new DataInUse(`Another Cortex core is using ${path}. Stop it first.`);

function migrate(path: string): void {
  const p = Bun.spawnSync([resolveBinary(), "--migrations-dir", MIGRATIONS, "--no-dump-schema", "up"], {
    env: { ...process.env, DATABASE_URL: `sqlite:${path}` },
    stdout: "pipe",
    stderr: "pipe",
  });
  const out = p.stderr.toString() || p.stdout.toString();
  if (/database is locked/i.test(out)) throw inUse(path);
  if (!p.success) throw new Error(`Migrations failed: ${out}`);
}

// dbmate waits silently on a locked file, so probe the lock first.
function assertFree(path: string) {
  if (!existsSync(path)) return;
  const probe = new Database(path);
  try {
    probe.exec("PRAGMA busy_timeout = 1500");
    probe.query("SELECT count(*) FROM sqlite_master").get();
  } catch (e) {
    throw /locked|busy/i.test(String(e)) ? inUse(path) : e;
  } finally {
    probe.close();
  }
}

/** `version`: the image's version, checked against the one that last opened the file before any migration runs. */
export function openDb(path: string, version?: { version: string; snapshots: string; now: number }): Database {
  mkdirSync(dirname(path), { recursive: true });
  assertFree(path);
  if (version) guardVersion(path, version.version, version.snapshots, version.now);
  migrate(path);
  const db = new Database(path, { strict: true });
  // One core per data folder: the lock makes a second process fail here, so a run's owner is always this process or dead.
  db.exec("PRAGMA busy_timeout = 2000; PRAGMA locking_mode = EXCLUSIVE;");
  try {
    // DELETE, not WAL: WAL's shared memory does not survive Docker Desktop bind mounts.
    const mode = db.query<{ journal_mode: string }, []>("PRAGMA journal_mode = DELETE").get();
    if (mode?.journal_mode !== "delete") throw inUse(path);
    db.exec("BEGIN EXCLUSIVE; COMMIT;");
  } catch (e) {
    db.close();
    throw /locked|busy/i.test(String(e)) ? inUse(path) : e;
  }
  db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  return db;
}

export const newId = (prefix: "p" | "t" | "r" | "a" | "x" | "d" | "s" | "u" | "m" | "c" | "w" | "n" | "k") => `${prefix}_${Bun.randomUUIDv7()}`;
