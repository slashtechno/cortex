// Projects, tasks and the request ids that make a resent message a no-op.
import type { Database } from "bun:sqlite";
import type { ProjectSummary, TaskSummary } from "@cortex/shared";
import { newId } from "./db.ts";

export type Mode = "strict" | "auto";
export type Task = { id: string; projectId: string; projectSlug: string; title: string; model: string; mode: Mode; seq: number; epoch: number };

type TaskRow = { id: string; project_id: string; slug: string; title: string; model: string; mode: Mode; seq: number; epoch: number; updated_at: number };

export function createTaskRows(db: Database, now: () => number) {
  function task(id: string): Task | null {
    const r = db.query<TaskRow, [string]>("SELECT t.*, p.slug FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.id = ?").get(id);
    return r ? { id: r.id, projectId: r.project_id, projectSlug: r.slug, title: r.title, model: r.model, mode: r.mode, seq: r.seq, epoch: r.epoch } : null;
  }

  return {
    task,

    projects(): ProjectSummary[] {
      return db
        .query<{ id: string; slug: string; name: string; is_home: number }, []>("SELECT id, slug, name, is_home FROM projects ORDER BY is_home DESC, name")
        .all()
        .map((p) => ({ id: p.id, slug: p.slug, name: p.name, isHome: !!p.is_home }));
    },

    createTask(o: { projectId?: string; model: string; title?: string; mode?: Mode }): Task {
      const id = newId("t");
      const at = now();
      const projectId = o.projectId ?? "p_home";
      db.run("INSERT INTO tasks (id, project_id, title, model, mode, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [id, projectId, o.title ?? "", o.model, o.mode ?? "strict", at, at]);
      return task(id)!;
    },

    tasks(): TaskSummary[] {
      return db
        .query<TaskRow & { status: string | null }, []>(
          `SELECT t.*, (SELECT status FROM runs r WHERE r.task_id = t.id ORDER BY created_at DESC LIMIT 1) AS status
           FROM tasks t WHERE kind = 'chat' ORDER BY updated_at DESC`,
        )
        .all()
        .map((t) => ({ id: t.id, projectId: t.project_id, title: t.title, status: t.status ?? "idle", updatedAt: t.updated_at }));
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
  };
}
