// Projects, tasks and the request ids that make a resent message or notice a no-op.
import type { Database } from "bun:sqlite";
import type { ProjectSummary, Resource, TaskKind, TaskSummary } from "@cortex/shared";
import { newId } from "./db.ts";

export type Mode = "strict" | "auto";
export type Task = { id: string; projectId: string; projectSlug: string; kind: TaskKind; parentId: string | null; title: string; model: string; mode: Mode; seq: number; epoch: number };
export type Project = ProjectSummary;

type TaskRow = { id: string; project_id: string; slug: string; kind: TaskKind; parent_id: string | null; title: string; model: string; mode: Mode; seq: number; epoch: number; updated_at: number };
type ProjectRow = { id: string; slug: string; name: string; is_home: number };

const toProject = (p: ProjectRow): Project => ({ id: p.id, slug: p.slug, name: p.name, isHome: !!p.is_home });

export function createTaskRows(db: Database, now: () => number, changed: (resource: Resource, id: string) => void) {
  function task(id: string): Task | null {
    const r = db.query<TaskRow, [string]>("SELECT t.*, p.slug FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.id = ?").get(id);
    return r
      ? { id: r.id, projectId: r.project_id, projectSlug: r.slug, kind: r.kind, parentId: r.parent_id, title: r.title, model: r.model, mode: r.mode, seq: r.seq, epoch: r.epoch }
      : null;
  }

  function project(id: string): Project | null {
    const r = db.query<ProjectRow, [string]>("SELECT id, slug, name, is_home FROM projects WHERE id = ?").get(id);
    return r ? toProject(r) : null;
  }

  return {
    task,
    project,

    projects(): Project[] {
      return db.query<ProjectRow, []>("SELECT id, slug, name, is_home FROM projects ORDER BY is_home DESC, name COLLATE NOCASE").all().map(toProject);
    },

    slugTaken(slug: string): boolean {
      return !!db.query("SELECT 1 FROM projects WHERE slug = ?").get(slug);
    },

    createProject(o: { slug: string; name: string }): Project {
      const id = newId("p");
      db.run("INSERT INTO projects (id, home_id, slug, name, created_at) VALUES (?, 'home', ?, ?, ?)", [id, o.slug, o.name, now()]);
      changed("project", id);
      return project(id)!;
    },

    renameProject(id: string, name: string) {
      db.run("UPDATE projects SET name = ? WHERE id = ?", [name, id]);
      changed("project", id);
    },

    /** Deletes a project that is not Home, with everything it owns; false when there was nothing to delete. */
    deleteProject(id: string): boolean {
      const ok = db.run("DELETE FROM projects WHERE id = ? AND is_home = 0", [id]).changes === 1;
      if (ok) changed("project", id);
      return ok;
    },

    createTask(o: { projectId?: string; model: string; title?: string; mode?: Mode; kind?: TaskKind; parentId?: string }): Task {
      const id = newId("t");
      const at = now();
      db.run("INSERT INTO tasks (id, project_id, kind, parent_id, title, model, mode, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", [
        id, o.projectId ?? "p_home", o.kind ?? "chat", o.parentId ?? null, o.title ?? "", o.model, o.mode ?? "strict", at, at,
      ]);
      changed("task", id);
      return task(id)!;
    },

    /** Chats and their children, newest first. */
    tasks(): TaskSummary[] {
      return db
        .query<TaskRow & { status: string | null }, []>(
          `SELECT t.*, (SELECT status FROM runs r WHERE r.task_id = t.id ORDER BY created_at DESC LIMIT 1) AS status
           FROM tasks t WHERE kind IN ('chat', 'child') ORDER BY updated_at DESC`,
        )
        .all()
        .map((t) => ({ id: t.id, projectId: t.project_id, kind: t.kind, parentId: t.parent_id, title: t.title, status: t.status ?? "idle", updatedAt: t.updated_at }));
    },

    /** The task and its children: what a delete or a move takes with it. */
    family(id: string): string[] {
      return db.query<{ id: string }, [string, string]>("SELECT id FROM tasks WHERE id = ? OR parent_id = ?").all(id, id).map((r) => r.id);
    },

    taskIdsIn(projectId: string): string[] {
      return db.query<{ id: string }, [string]>("SELECT id FROM tasks WHERE project_id = ?").all(projectId).map((r) => r.id);
    },

    /** Every task id with its project's slug, for the reconciler. */
    taskFolders(): Map<string, string> {
      return new Map(db.query<{ id: string; slug: string }, []>("SELECT t.id, p.slug FROM tasks t JOIN projects p ON p.id = t.project_id").all().map((r) => [r.id, r.slug]));
    },

    /** Moves a task and its children to another project, with their jobs. */
    moveTasks(ids: string[], projectId: string) {
      const marks = ids.map(() => "?").join(",");
      db.run(`UPDATE tasks SET project_id = ? WHERE id IN (${marks})`, [projectId, ...ids]);
      db.run(`UPDATE jobs SET project_id = ? WHERE task_id IN (${marks})`, [projectId, ...ids]);
      for (const id of ids) changed("task", id);
    },

    setTitle(id: string, title: string) {
      db.run("UPDATE tasks SET title = ? WHERE id = ?", [title, id]);
      changed("task", id);
    },

    deleteTask(id: string) {
      db.run("DELETE FROM tasks WHERE id = ?", [id]);
      changed("task", id);
    },

    /** True when this request id was new for the task; records it. */
    claimRequest(taskId: string, requestId: string): boolean {
      return db.run("INSERT OR IGNORE INTO request_ids (task_id, request_id) VALUES (?, ?)", [taskId, requestId]).changes === 1;
    },

    /** Child tasks whose latest run has ended, for reporting results to their parents. */
    finishedChildren(): { taskId: string; parentId: string; runId: string; status: string }[] {
      return db
        .query<{ id: string; parent_id: string; run_id: string; status: string }, []>(
          `SELECT t.id, t.parent_id, r.id AS run_id, r.status FROM tasks t
           JOIN runs r ON r.id = (SELECT id FROM runs WHERE task_id = t.id ORDER BY created_at DESC LIMIT 1)
           WHERE t.parent_id IS NOT NULL AND r.status IN ('done','error','aborted')`,
        )
        .all()
        .map((r) => ({ taskId: r.id, parentId: r.parent_id, runId: r.run_id, status: r.status }));
    },
  };
}
