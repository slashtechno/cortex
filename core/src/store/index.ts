// The only module that writes SQL. Every change to a task's log goes through `append`, inside one transaction with the rows it changes.
import type { Database } from "bun:sqlite";
import { openDb } from "./db.ts";
import { createLog } from "./log.ts";
import { createTaskRows } from "./tasks.ts";
import { createRunRows } from "./runs.ts";
import { createActionRows } from "./actions.ts";
import { createHomeRows } from "./home.ts";
import { createJobRows } from "./jobs.ts";
import { createSecretRows } from "./secrets.ts";
import { createRuleRows } from "./rules.ts";
import { createProviderRows } from "./providers.ts";
import { createGrantRows } from "./grants.ts";
import { createConnectionRows } from "./connections.ts";
import { createScheduleRows } from "./schedules.ts";
import { createNoteRows } from "./notes.ts";
import { createSkillRows } from "./skills.ts";
import { createSearchRows } from "./search.ts";
import { createPasskeyRows } from "./passkeys.ts";
import { createSealedRows } from "./sealed.ts";
import { HOME_PROJECT } from "./db.ts";
import { dirname, join } from "node:path";

export type { Task, Mode, Project } from "./tasks.ts";
export { folderOf } from "./tasks.ts";
export type { Job } from "./jobs.ts";
export type { Run, RunStatus } from "./runs.ts";
export type { Action } from "./actions.ts";
export type { Home, Device } from "./home.ts";
export type { SecretRow } from "./secrets.ts";
export type { Provider } from "./providers.ts";
export type { Connection, ConnectionTool, ListedTool } from "./connections.ts";
export { DataInUse, HOME_PROJECT, newId } from "./db.ts";
export { Downgrade, stamp } from "./snapshot.ts";
export { readVaultHeader, type VaultHeader } from "./sealed.ts";
export { isQuietReply, withoutQuietToken, runReply, NO_REPLY, QUIET_REPLY, scheduleKind, type Schedule, type ScheduleRow } from "./schedules.ts";
export type { Note } from "./notes.ts";
export type { ChatMatch, ChatScope, ChatVector } from "./search.ts";
export type { PushDevice } from "./home.ts";
export type { Passkey } from "./passkeys.ts";

export type Store = ReturnType<typeof createStore>;

/** `version`: refuse a database a newer Cortex opened, snapshot one an older one did, then record this version. */
export function createStore(path: string, now: () => number = Date.now, o: { version?: string } = {}) {
  const db: Database = openDb(path, o.version ? { version: o.version, snapshots: join(dirname(path), "backups", "snapshots"), now: now() } : undefined);
  db.transaction(() => {
    db.run("INSERT OR IGNORE INTO home (id, created_at) VALUES ('home', ?)", [now()]);
    db.run("INSERT OR IGNORE INTO projects (id, home_id, slug, name, is_home, created_at) VALUES (?, 'home', 'home', 'Home', 1, ?)", [HOME_PROJECT, now()]);
    if (o.version) db.run("UPDATE home SET boot_version = ?", [o.version]);
  })();

  const log = createLog(db, now);
  return {
    db,
    ...log,
    ...createTaskRows(db, now, log.changed),
    ...createJobRows(db, now, log.changed),
    ...createRunRows(db, now),
    ...createActionRows(db, now),
    ...createHomeRows(db, now),
    ...createSecretRows(db, now, log.changed),
    ...createRuleRows(db, now, log.changed),
    ...createProviderRows(db, now, log.changed),
    ...createConnectionRows(db, now, log.changed),
    ...createGrantRows(db, now, log.changed),
    ...createScheduleRows(db, now, log.changed),
    ...createNoteRows(db, now, log.changed),
    ...createSkillRows(db, now, log.changed),
    ...createSearchRows(db),
    ...createPasskeyRows(db, now),
    ...createSealedRows(db),
    /** A consistent copy of the database, made on the connection that holds the lock. */
    snapshotTo: (file: string) => void db.run("VACUUM INTO ?", [file]),
    close: () => db.close(),
  };
}
