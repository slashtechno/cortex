// The only module that writes SQL. Every change to a task's log goes through `append`, inside one transaction with the rows it changes.
import type { Database } from "bun:sqlite";
import { openDb } from "./db.ts";
import { createLog } from "./log.ts";
import { createTaskRows } from "./tasks.ts";
import { createRunRows } from "./runs.ts";
import { createActionRows } from "./actions.ts";
import { createHomeRows } from "./home.ts";
import { createJobRows } from "./jobs.ts";

export type { Task, Mode, Project } from "./tasks.ts";
export type { Job } from "./jobs.ts";
export type { Run, RunStatus } from "./runs.ts";
export type { Action } from "./actions.ts";
export type { Home, Device } from "./home.ts";
export { DataInUse, newId } from "./db.ts";

export type Store = ReturnType<typeof createStore>;

export function createStore(path: string, now: () => number = Date.now) {
  const db: Database = openDb(path);
  db.transaction(() => {
    db.run("INSERT OR IGNORE INTO home (id, created_at) VALUES ('home', ?)", [now()]);
    db.run("INSERT OR IGNORE INTO projects (id, home_id, slug, name, is_home, created_at) VALUES ('p_home', 'home', 'home', 'Home', 1, ?)", [now()]);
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
    close: () => db.close(),
  };
}
