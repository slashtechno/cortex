// Before migrating a database another version last opened: refuse a newer one, and keep a VACUUM INTO copy of an older one.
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

/** Throws Downgrade when a newer Cortex last opened the file; snapshots it when another version did. Returns whether it snapshotted. */
export function guardVersion(path: string, version: string, dir: string, now: number): boolean {
  if (!existsSync(path)) return false;
  const db = new Database(path);
  try {
    const hasHome = !!db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'home'").get();
    if (!hasHome) return false;
    const stored = storedVersion(db);
    if (stored && Bun.semver.order(stored, version) > 0)
      throw new Downgrade(
        `cortex.db was last opened by Cortex ${stored}, newer than this image (${version}). To roll back, restore a snapshot made before that upgrade ` +
          `(data/backups/snapshots/pre-${stored}-*.db, copied over data/cortex.db with the stack down), or run the ${stored} image again.`,
      );
    if (stored === version) return false;
    mkdirSync(dir, { recursive: true });
    db.run(`VACUUM INTO ?`, [join(dir, `pre-${version}-${stamp(now)}.db`)]);
    const old = readdirSync(dir)
      .filter((f) => SNAPSHOT.test(f))
      .sort((a, b) => a.match(SNAPSHOT)![2]!.localeCompare(b.match(SNAPSHOT)![2]!));
    for (const f of old.slice(0, Math.max(0, old.length - KEEP))) rmSync(join(dir, f), { force: true });
    return true;
  } finally {
    db.close();
  }
}
