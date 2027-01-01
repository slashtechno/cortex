import { chmodSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type Db = DatabaseSync;

const migrations = join(import.meta.dirname, "migrations");

/** Opens the database in a data folder, making both on first use. */
export function openDb(folder: string): Db {
  mkdirSync(folder, { recursive: true });
  const path = join(folder, "cortex.db");
  const db = new DatabaseSync(path);
  chmodSync(path, 0o600); // it holds tokens and keys
  // Exclusive, so a second Cortex on the same folder fails instead of running every session twice.
  db.exec("PRAGMA locking_mode = EXCLUSIVE; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = OFF;");
  migrate(db); // without foreign keys, or replacing a table would delete every row that belongs to it
  db.exec("PRAGMA foreign_keys = ON");
  return db;
}

export const dataFolder = process.env.CORTEX_DATA ?? "data";

/** The one database of this Cortex. */
export const db = openDb(dataFolder);

/** Runs the numbered files in migrations/ that this database has not had yet. */
function migrate(db: Db) {
  const { user_version: done } = db.prepare("PRAGMA user_version").get() as { user_version: number };
  for (const file of readdirSync(migrations).sort()) {
    const number = Number.parseInt(file, 10);
    if (number <= done) continue;
    transaction(db, () => {
      db.exec(readFileSync(join(migrations, file), "utf8"));
      if (db.prepare("PRAGMA foreign_key_check").get())
        throw new Error(`${file} leaves rows that belong to nothing`);
      db.exec(`PRAGMA user_version = ${number}`);
    });
  }
}

/** Makes every change in work, or none of them. */
function transaction(db: Db, work: () => void) {
  db.exec("BEGIN IMMEDIATE");
  try {
    work();
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function getSetting<T>(userId: string, name: string): T | undefined {
  const row = db.prepare("SELECT value FROM settings WHERE user_id = ? AND name = ?").get(userId, name);
  return row && (JSON.parse(row.value as string) as T);
}

export function setSetting(userId: string, name: string, value: unknown) {
  db.prepare(
    `INSERT INTO settings (user_id, name, value) VALUES (?, ?, ?)
     ON CONFLICT (user_id, name) DO UPDATE SET value = excluded.value`,
  ).run(userId, name, JSON.stringify(value));
}
