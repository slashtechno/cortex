// Before migrating a database: refuse one with migrations this image lacks, and keep a VACUUM INTO copy of one that is about to change.
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

export class Downgrade extends Error {}

const KEEP = 5;
export const SNAPSHOT = /^pre-(.+)-(\d{8}-\d{6}\d{3})\.db$/;

/** A sortable UTC stamp, such as 20261205-142233123. */
export const stamp = (at: number) =>
  new Date(at)
    .toISOString()
    .replace(/[-:T]/g, "")
    .replace(/\.(\d{3})Z$/, "$1")
    .replace(/^(\d{8})/, "$1-");

/** The version that last opened the database; null for a database from before versions were kept. */
function storedVersion(db: Database): string | null {
  try {
    return db.query<{ v: string | null }, []>("SELECT boot_version AS v FROM home").get()?.v ?? null;
  } catch {
    return null;
  }
}

/** Throws Downgrade when a newer Cortex migrated the file; copies it to `snapshots` when this image has migrations it lacks. `version` only names the copy and the message. */
export function guardMigrations(path: string, o: { version: string; migrations: string; snapshots: string; now: number }) {
  if (!existsSync(path)) return;
  const db = new Database(path);
  try {
    const hasHome = !!db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'home'").get();
    if (!hasHome) return;
    const applied = new Set(
      db
        .query<{ version: string }, []>("SELECT version FROM schema_migrations")
        .all()
        .map((r) => r.version),
    );
    const known = new Set(
      readdirSync(o.migrations)
        .filter((f) => f.endsWith(".sql"))
        .map((f) => f.split("_")[0]!),
    );
    if (!applied.isSubsetOf(known))
      throw new Downgrade(
        `cortex.db was changed by a newer Cortex than this image (${o.version}); ${storedVersion(db) ?? "an unknown version"} last opened it. To roll back, restore the snapshot ` +
          "made before that upgrade (in data/backups/snapshots, copied over data/cortex.db with the stack down), or run the newer image again.",
      );
    if (known.isSubsetOf(applied)) return;
    mkdirSync(o.snapshots, { recursive: true });
    db.run(`VACUUM INTO ?`, [join(o.snapshots, `pre-${o.version}-${stamp(o.now)}.db`)]);
    const old = readdirSync(o.snapshots)
      .filter((f) => SNAPSHOT.test(f))
      .sort((a, b) => a.match(SNAPSHOT)![2]!.localeCompare(b.match(SNAPSHOT)![2]!));
    for (const f of old.slice(0, Math.max(0, old.length - KEEP))) rmSync(join(o.snapshots, f), { force: true });
  } finally {
    db.close();
  }
}
