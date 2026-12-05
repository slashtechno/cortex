// The only module that writes SQL. Every write that changes a task's log goes through append, inside one transaction.
import type { Database } from "bun:sqlite";
import type { EventData, EventType, ProjectSummary, RunTrigger, TaskEvent, TaskSummary } from "@cortex/shared";
import { newId, openDb } from "./db.ts";

type EventRow = { seq: number; type: EventType; data: string; at: number };
type RunRow = { id: string; task_id: string; trigger: RunTrigger; attended: number; status: string; owner: string | null };
type TaskRow = { id: string; project_id: string; title: string; model: string; seq: number; created_at: number; updated_at: number };

export type Run = { id: string; taskId: string; trigger: RunTrigger; attended: boolean; status: string; owner: string | null };
export type Task = { id: string; projectId: string; title: string; model: string; seq: number };

const toEvent = (r: EventRow) => ({ seq: r.seq, type: r.type, data: JSON.parse(r.data), at: r.at }) as TaskEvent;
const toRun = (r: RunRow): Run => ({ id: r.id, taskId: r.task_id, trigger: r.trigger, attended: !!r.attended, status: r.status, owner: r.owner });

export type Store = ReturnType<typeof createStore>;

export function createStore(path: string, now: () => number = Date.now) {
  const db: Database = openDb(path);
  const listeners = new Set<(taskId: string, e: TaskEvent) => void>();

  db.transaction(() => {
    db.run("INSERT OR IGNORE INTO home (id, created_at) VALUES ('home', ?)", [now()]);
    db.run("INSERT OR IGNORE INTO projects (id, home_id, slug, name, is_home, created_at) VALUES ('p_home', 'home', 'home', 'Home', 1, ?)", [now()]);
  })();

  /** Appends one event at the task's next seq. Call inside a transaction when other rows change with it. */
  function append<K extends EventType>(taskId: string, type: K, data: EventData[K], runId?: string): TaskEvent {
    const at = now();
    const row = db.query<{ seq: number }, [number, string]>("UPDATE tasks SET seq = seq + 1, updated_at = ? WHERE id = ? RETURNING seq").get(at, taskId);
    if (!row) throw new Error(`No task ${taskId}`);
    db.run("INSERT INTO events (task_id, seq, run_id, type, data, at) VALUES (?, ?, ?, ?, ?, ?)", [taskId, row.seq, runId ?? null, type, JSON.stringify(data), at]);
    const event = { seq: row.seq, type, data, at } as TaskEvent;
    pending.push([taskId, event]);
    return event;
  }

  // Listeners hear an event only once its transaction commits.
  let pending: [string, TaskEvent][] = [];
  const tx = <T>(fn: () => T): T => {
    try {
      const out = db.transaction(fn)();
      const done = pending;
      pending = [];
      for (const [id, e] of done) for (const l of listeners) l(id, e);
      return out;
    } catch (err) {
      pending = [];
      throw err;
    }
  };

  return {
    db,
    tx,
    append: <K extends EventType>(taskId: string, type: K, data: EventData[K], runId?: string) => tx(() => append(taskId, type, data, runId)),
    appendIn: append,
    onEvent(fn: (taskId: string, e: TaskEvent) => void) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    events(taskId: string, after = 0): TaskEvent[] {
      return db.query<EventRow, [string, number]>("SELECT seq, type, data, at FROM events WHERE task_id = ? AND seq > ? ORDER BY seq").all(taskId, after).map(toEvent);
    },

    projects(): ProjectSummary[] {
      return db.query<{ id: string; slug: string; name: string; is_home: number }, []>("SELECT id, slug, name, is_home FROM projects ORDER BY is_home DESC, name").all()
        .map((p) => ({ id: p.id, slug: p.slug, name: p.name, isHome: !!p.is_home }));
    },

    createTask(o: { projectId?: string; model: string; title?: string }): Task {
      const id = newId("t");
      const at = now();
      db.run("INSERT INTO tasks (id, project_id, title, model, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)", [id, o.projectId ?? "p_home", o.title ?? "", o.model, at, at]);
      return { id, projectId: o.projectId ?? "p_home", title: o.title ?? "", model: o.model, seq: 0 };
    },

    task(id: string): Task | null {
      const r = db.query<TaskRow, [string]>("SELECT * FROM tasks WHERE id = ?").get(id);
      return r ? { id: r.id, projectId: r.project_id, title: r.title, model: r.model, seq: r.seq } : null;
    },

    tasks(): TaskSummary[] {
      return db.query<TaskRow & { status: string | null }, []>(
        `SELECT t.*, (SELECT status FROM runs r WHERE r.task_id = t.id ORDER BY created_at DESC LIMIT 1) AS status
         FROM tasks t WHERE kind = 'chat' ORDER BY updated_at DESC`,
      ).all().map((t) => ({ id: t.id, projectId: t.project_id, title: t.title, status: t.status ?? "idle", updatedAt: t.updated_at }));
    },

    setTitle(id: string, title: string) {
      db.run("UPDATE tasks SET title = ? WHERE id = ?", [title, id]);
    },

    deleteTask(id: string) {
      db.run("DELETE FROM tasks WHERE id = ?", [id]);
    },

    /** True when this request id was new for the task; records it. */
    claimRequest(taskId: string, requestId: string): boolean {
      return db.run("INSERT OR IGNORE INTO request_ids (task_id, request_id) VALUES (?, ?)", [taskId, requestId]).changes === 1;
    },

    liveRun(taskId: string): Run | null {
      const r = db.query<RunRow, [string]>("SELECT * FROM runs WHERE task_id = ? AND status IN ('queued','running','parked')").get(taskId);
      return r ? toRun(r) : null;
    },

    queueRun(taskId: string, trigger: RunTrigger, attended = true): Run {
      const id = newId("r");
      db.run("INSERT INTO runs (id, task_id, trigger, attended, created_at) VALUES (?, ?, ?, ?, ?)", [id, taskId, trigger, attended ? 1 : 0, now()]);
      return { id, taskId, trigger, attended, status: "queued", owner: null };
    },

    /** Claims a queued run for this process; false when another claimed it first. */
    claimRun(runId: string, owner: string): boolean {
      return db.run("UPDATE runs SET status = 'running', owner = ? WHERE id = ? AND status = 'queued'", [owner, runId]).changes === 1;
    },

    finishRun(runId: string, status: "done" | "error" | "aborted") {
      db.run("UPDATE runs SET status = ?, finished_at = ? WHERE id = ?", [status, now(), runId]);
    },

    /** Runs left running by an earlier process go back to the queue; returns the queued ones. */
    requeueOrphans(owner: string): Run[] {
      db.run("UPDATE runs SET status = 'queued', owner = NULL WHERE status = 'running' AND owner IS NOT ?", [owner]);
      return db.query<RunRow, []>("SELECT * FROM runs WHERE status = 'queued' ORDER BY created_at").all().map(toRun);
    },

    close: () => db.close(),
  };
}
