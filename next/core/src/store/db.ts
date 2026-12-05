// Opens cortex.db: migrations by dbmate, then the one connection the process keeps.
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

const MIGRATIONS = join(import.meta.dir, "migrations");
const DBMATE = join(import.meta.dir, "../../../node_modules/.bin/dbmate");

function migrate(path: string): void {
  const p = Bun.spawnSync([DBMATE, "--migrations-dir", MIGRATIONS, "--no-dump-schema", "up"], {
    env: { ...process.env, DATABASE_URL: `sqlite:${path}` },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (!p.success) throw new Error(`Migrations failed: ${p.stderr.toString() || p.stdout.toString()}`);
}

export function openDb(path: string): Database {
  mkdirSync(dirname(path), { recursive: true });
  migrate(path);
  const db = new Database(path, { strict: true });
  // DELETE, not WAL: WAL's shared memory does not survive Docker Desktop bind mounts.
  const mode = db.query<{ journal_mode: string }, []>("PRAGMA journal_mode = DELETE").get();
  if (mode?.journal_mode !== "delete") throw new Error(`journal_mode is ${mode?.journal_mode}; another process has ${path} open`);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  return db;
}

export const newId = (prefix: "p" | "t" | "r") => `${prefix}_${Bun.randomUUIDv7()}`;
