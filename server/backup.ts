// Copies the database once a day, into backups/ beside it. The files in boxes are pouch's to back up.
import { chmodSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { backup } from "node:sqlite";
import { dataFolder, db } from "./db.ts";

const folder = join(dataFolder, "backups");
const kept = 7; // a week, so that a mistake can be noticed in time

/** Makes today's copy if there is none yet. */
export async function backUp(day = new Date().toISOString().slice(0, 10)) {
  mkdirSync(folder, { recursive: true });
  const copies = () =>
    readdirSync(folder)
      .filter((name) => /^\d{4}-\d\d-\d\d\.db$/.test(name))
      .sort();
  if (copies().includes(`${day}.db`)) return;
  const unfinished = join(folder, "unfinished");
  rmSync(unfinished, { force: true });
  await backup(db, unfinished);
  chmodSync(unfinished, 0o600); // it holds tokens and keys
  renameSync(unfinished, join(folder, `${day}.db`));
  for (const old of copies().slice(0, -kept)) rmSync(join(folder, old));
}

export function startBackups() {
  const work = () => backUp().catch((error) => console.error("The daily backup failed:", error));
  work();
  setInterval(work, 60 * 60 * 1000);
}
