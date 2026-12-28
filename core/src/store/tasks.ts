// Projects, tasks and the request ids that make a resent message or notice a no-op.
import type { Database } from "bun:sqlite";
import { clip, projectFolder, runState, taskFolder, toolSubject, type EventData, type ProjectSummary, type Resource, type TaskKind, type TaskSummary, type ToolCall } from "@cortex/shared";
import { UNCATEGORIZED, newId } from "./db.ts";
import { offerLikeUncategorized } from "./offers.ts";
import { NO_REPLY } from "./schedules.ts";

/** A call as a running child's latest step, short enough for its parent's line. */
const stepOf = (c: ToolCall, gated: EventData["tool.gated"] | null) => ({ tool: c.tool, subject: clip(toolSubject({ ...c, target: gated?.callId === c.callId ? gated.target : undefined }), 120) });

export type Mode = "strict" | "auto";
export type Task = {
  id: string;
  projectId: string;
  kind: TaskKind;
  parentId: string | null;
  scheduleId: string | null;
  title: string;
  providerId: string | null;
  model: string;
  mode: Mode;
  browser: string | null;
  seq: number;
  epoch: number;
};

export type Project = ProjectSummary;

type TaskRow = {
  id: string;
  project_id: string;
  kind: TaskKind;
  parent_id: string | null;
  schedule_id: string | null;
  title: string;
  provider_id: string | null;
  model: string;
  mode: Mode;
  browser: string | null;
  seq: number;
  epoch: number;
  updated_at: number;
};
type ProjectRow = { id: string; slug: string; name: string; mode: Mode; provider_id: string | null; model: string | null; created_at: number };

const toProject = (p: ProjectRow): Project => ({
  id: p.id,
  slug: p.slug,
  name: p.name,
  mode: p.mode,
  model: p.provider_id && p.model ? { providerId: p.provider_id, model: p.model } : null,
  createdAt: p.created_at,
});
const PROJECT = "SELECT id, slug, name, mode, provider_id, model, created_at FROM projects";

export function createTaskRows(db: Database, now: () => number, changed: (resource: Resource, id: string) => void) {
  function task(id: string): Task | null {
    const r = db.query<TaskRow, [string]>("SELECT * FROM tasks WHERE id = ?").get(id);
    return r
      ? {
          id: r.id,
          projectId: r.project_id,
          kind: r.kind,
          parentId: r.parent_id,
          scheduleId: r.schedule_id,
          title: r.title,
          providerId: r.provider_id,
          model: r.model,
          mode: r.mode,
          browser: r.browser,
          seq: r.seq,
          epoch: r.epoch,
        }
      : null;
  }

  /** The task and its children: what a delete, a move or a mode change takes with it. */
  const family = (id: string): string[] =>
    db
      .query<{ id: string }, [string, string]>("SELECT id FROM tasks WHERE id = ? OR parent_id = ?")
      .all(id, id)
      .map((r) => r.id);

  function project(id: string): Project | null {
    const r = db.query<ProjectRow, [string]>(`${PROJECT} WHERE id = ?`).get(id);
    return r ? toProject(r) : null;
  }

  return {
    task,
    project,

    /** Uncategorized first, then the project with the latest task activity, so the one in use is near the top. */
    projects(): Project[] {
      return db
        .query<ProjectRow, [string]>(`${PROJECT} p ORDER BY p.id = ? DESC, COALESCE((SELECT MAX(updated_at) FROM tasks t WHERE t.project_id = p.id), p.created_at) DESC, name COLLATE NOCASE`)
        .all(UNCATEGORIZED)
        .map(toProject);
    },

    slugTaken(slug: string): boolean {
      return !!db.query("SELECT 1 FROM projects WHERE slug = ?").get(slug);
    },

    createProject(o: { slug: string; name: string }): Project {
      const id = newId("p");
      db.run("INSERT INTO projects (id, home_id, slug, name, created_at) VALUES (?, 'home', ?, ?, ?)", [id, o.slug, o.name, now()]);
      offerLikeUncategorized(db, id);
      changed("project", id);
      return project(id)!;
    },

    renameProject(id: string, name: string) {
      db.run("UPDATE projects SET name = ? WHERE id = ?", [name, id]);
      changed("project", id);
    },

    /** Deletes a project that is not Uncategorized, with everything it owns but its apps, which move to Uncategorized; false when there was nothing to delete. */
    deleteProject(id: string): boolean {
      if (id === UNCATEGORIZED) return false;
      db.run("UPDATE jobs SET task_id = NULL WHERE keep = 1 AND task_id IN (SELECT id FROM tasks WHERE project_id = ?)", [id]);
      db.run("UPDATE jobs SET project_id = ? WHERE keep = 1 AND project_id = ?", [UNCATEGORIZED, id]);
      const ok = db.run("DELETE FROM projects WHERE id = ?", [id]).changes > 0;
      if (ok) changed("project", id);
      return ok;
    },

    /** Without a mode, the task takes its project's default. */
    createTask(o: {
      projectId?: string;
      providerId?: string | null;
      model: string;
      title?: string;
      mode?: Mode;
      browser?: string | null;
      kind?: TaskKind;
      parentId?: string;
      scheduleId?: string;
    }): Task {
      const id = newId("t");
      const at = now();
      const projectId = o.projectId ?? UNCATEGORIZED;
      const mode = o.mode ?? project(projectId)?.mode ?? "strict";
      db.run("INSERT INTO tasks (id, project_id, kind, parent_id, schedule_id, title, provider_id, model, mode, browser, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [
        id,
        projectId,
        o.kind ?? "chat",
        o.parentId ?? null,
        o.scheduleId ?? null,
        o.title ?? "",
        o.providerId ?? null,
        o.model,
        mode,
        o.browser ?? null,
        at,
        at,
      ]);
      changed("task", id);
      return task(id)!;
    },

    /** Chats and their children, newest first; a scheduled run joins them once the user writes in it, and until then is one of Home's updates. */
    tasks(): TaskSummary[] {
      return db
        .query<TaskRow & { live_schedule_id: string | null; status: string | null; user_wrote: number; last_call: string | null; last_gated: string | null }, []>(
          `SELECT t.*, (SELECT s.id FROM schedules s WHERE s.id = t.schedule_id) AS live_schedule_id,
             (SELECT status FROM runs r WHERE r.task_id = t.id ORDER BY created_at DESC LIMIT 1) AS status,
             EXISTS (SELECT 1 FROM events e WHERE e.task_id = t.id AND e.type = 'message.user') AS user_wrote,
             CASE WHEN t.kind = 'child' AND EXISTS (SELECT 1 FROM runs r WHERE r.task_id = t.id AND r.status IN ('queued', 'running'))
               THEN (SELECT json_extract(e.data, '$.toolCalls[#-1]') FROM events e
               WHERE e.task_id = t.id AND e.type = 'message.assistant' ORDER BY e.seq DESC LIMIT 1) END AS last_call,
             CASE WHEN t.kind = 'child' THEN (SELECT e.data FROM events e WHERE e.task_id = t.id AND e.type = 'tool.gated' ORDER BY e.seq DESC LIMIT 1) END AS last_gated
           FROM tasks t ORDER BY updated_at DESC`,
        )
        .all()
        .map((t) => ({
          id: t.id,
          projectId: t.project_id,
          kind: t.kind,
          parentId: t.parent_id,
          scheduleId: t.live_schedule_id,
          title: t.title,
          status: t.status ?? "idle",
          updatedAt: t.updated_at,
          mode: t.mode,
          browser: t.browser,
          providerId: t.provider_id,
          model: t.model,
          userWrote: t.user_wrote === 1,
          ...(t.last_call && runState(t.status ?? "") === "running" ? { step: stepOf(JSON.parse(t.last_call) as ToolCall, t.last_gated ? JSON.parse(t.last_gated) : null) } : {}),
        }));
    },

    family,

    /** Whether `maker` is this task, its parent or another of its children: one piece of work, so what any of them made is the task's own. */
    ownWork: (task: Pick<Task, "id" | "parentId">, maker: string | null) => maker !== null && family(task.parentId ?? task.id).includes(maker),

    /** A task's children, oldest first, each with how its latest run went. */
    children(parentId: string): { id: string; title: string; status: string }[] {
      return db
        .query<{ id: string; title: string; status: string | null }, [string]>(
          `SELECT t.id, t.title, (SELECT status FROM runs r WHERE r.task_id = t.id ORDER BY created_at DESC LIMIT 1) AS status
           FROM tasks t WHERE t.parent_id = ? ORDER BY t.created_at`,
        )
        .all(parentId)
        .map((t) => ({ id: t.id, title: t.title, status: t.status ?? "idle" }));
    },

    taskIdsIn(projectId: string): string[] {
      return db
        .query<{ id: string }, [string]>("SELECT id FROM tasks WHERE project_id = ?")
        .all(projectId)
        .map((r) => r.id);
    },

    /** Everything a project's files are in: its own folder, then its tasks'. */
    projectFolders(p: Pick<Project, "id" | "slug">): string[] {
      const tasks = db.query<{ id: string }, [string]>("SELECT id FROM tasks WHERE project_id = ? AND parent_id IS NULL").all(p.id);
      return [projectFolder(p.slug), ...tasks.map((t) => taskFolder({ id: t.id, parentId: null }))];
    },

    taskIds(): Set<string> {
      return new Set(
        db
          .query<{ id: string }, []>("SELECT id FROM tasks")
          .all()
          .map((r) => r.id),
      );
    },

    /** Moves a task and its children to another project, with their commands; their apps stay. */
    moveTasks(ids: string[], projectId: string) {
      const marks = ids.map(() => "?").join(",");
      db.run(`UPDATE tasks SET project_id = ? WHERE id IN (${marks})`, [projectId, ...ids]);
      db.run(`UPDATE jobs SET project_id = ? WHERE keep = 0 AND task_id IN (${marks})`, [projectId, ...ids]);
      // A follow-up belongs to the project its task is in.
      db.run(`UPDATE schedules SET project_id = ? WHERE target_task_id IN (${marks})`, [projectId, ...ids]);
      for (const id of ids) changed("task", id);
    },

    /** A task's children work in its approval mode, so they change with it. */
    setTaskMode(id: string, mode: Mode) {
      const ids = family(id);
      db.run(`UPDATE tasks SET mode = ? WHERE id IN (${ids.map(() => "?").join(",")})`, [mode, ...ids]);
      for (const t of ids) changed("task", t);
    },

    /** Its children work in the same browser. */
    setTaskBrowser(id: string, browser: string | null) {
      const ids = family(id);
      db.run(`UPDATE tasks SET browser = ? WHERE id IN (${ids.map(() => "?").join(",")})`, [browser, ...ids]);
      for (const t of ids) changed("task", t);
    },

    setTaskModel(id: string, providerId: string, model: string) {
      db.run("UPDATE tasks SET provider_id = ?, model = ? WHERE id = ?", [providerId, model, id]);
      changed("task", id);
    },

    /**
     * Scheduled tasks before the `before` cursor (created_at, then id), newest first, with what their scheduled runs last said:
     * "The run failed." when the first did, the latest reply, NO_REPLY for runs with none, or the notice of a run that asked no model; null while a scheduled run is going. `scheduleId` only while the schedule exists.
     */
    updates(limit: number, before: { at: number; id: string } = { at: Number.MAX_SAFE_INTEGER, id: "" }): { id: string; title: string; scheduleId: string | null; at: number; text: string | null }[] {
      return db
        .query<{ id: string; title: string; schedule_id: string | null; created_at: number; text: string | null }, [string, number, number, string, number]>(
          // A conversation the user had in the task since is not the update.
          `SELECT t.id, t.title, s.id AS schedule_id, t.created_at, CASE WHEN EXISTS (SELECT 1 FROM runs r WHERE r.task_id = t.id AND r.trigger = 'schedule' AND r.status IN ('queued','running')) THEN NULL
             WHEN (SELECT r.status FROM runs r WHERE r.task_id = t.id AND r.trigger = 'schedule' ORDER BY r.created_at LIMIT 1) = 'error' THEN 'The run failed.' ELSE COALESCE(
             (SELECT json_extract(e.data, '$.text') FROM events e WHERE e.task_id = t.id AND e.type = 'message.assistant' AND json_extract(e.data, '$.text') != ''
                AND json_extract(e.data, '$.runId') IN (SELECT r.id FROM runs r WHERE r.task_id = t.id AND r.trigger = 'schedule') ORDER BY e.seq DESC LIMIT 1),
             CASE WHEN EXISTS (SELECT 1 FROM runs r WHERE r.task_id = t.id AND r.trigger = 'schedule') THEN ?1 END,
             (SELECT json_extract(e.data, '$.text') FROM events e WHERE e.task_id = t.id AND e.type = 'notice' ORDER BY e.seq LIMIT 1)
           ) END AS text
           FROM tasks t LEFT JOIN schedules s ON s.id = t.schedule_id WHERE t.kind = 'scheduled' AND (t.created_at < ?2 OR (t.created_at = ?3 AND t.id < ?4)) ORDER BY t.created_at DESC, t.id DESC LIMIT ?5`,
        )
        .all(NO_REPLY, before.at, before.at, before.id, limit)
        .map((r) => ({ id: r.id, title: r.title, scheduleId: r.schedule_id, at: r.created_at, text: r.text }));
    },

    /** Scheduled tasks started before `before` that the user never wrote in, with nothing waiting and no run live: retention's to delete. */
    staleRuns(before: number): string[] {
      return db
        .query<{ id: string }, [number]>(
          `SELECT t.id FROM tasks t WHERE t.kind = 'scheduled' AND t.created_at < ?
             AND NOT EXISTS (SELECT 1 FROM events e WHERE e.task_id = t.id AND e.type = 'message.user')
             AND NOT EXISTS (SELECT 1 FROM actions a WHERE a.task_id = t.id AND a.state = 'pending')
             AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.task_id = t.id AND r.status IN ('queued','running','parked'))`,
        )
        .all(before)
        .map((r) => r.id);
    },

    setProjectModel(id: string, ref: { providerId: string; model: string } | null) {
      db.run("UPDATE projects SET provider_id = ?, model = ? WHERE id = ?", [ref?.providerId ?? null, ref?.model ?? null, id]);
      changed("project", id);
    },

    setProjectMode(id: string, mode: Mode) {
      db.run("UPDATE projects SET mode = ? WHERE id = ?", [mode, id]);
      changed("project", id);
    },

    setTitle(id: string, title: string) {
      db.run("UPDATE tasks SET title = ? WHERE id = ?", [title, id]);
      changed("task", id);
    },

    /** Its children, log and commands go with it; its apps stay in their project. */
    deleteTask(id: string) {
      const ids = family(id);
      db.run(`UPDATE jobs SET task_id = NULL WHERE keep = 1 AND task_id IN (${ids.map(() => "?").join(",")})`, ids);
      db.run("DELETE FROM tasks WHERE id = ?", [id]);
      changed("task", id);
    },

    /** True when this request id was new for the task; records it. */
    claimRequest(taskId: string, requestId: string): boolean {
      return db.run("INSERT OR IGNORE INTO request_ids (task_id, request_id) VALUES (?, ?)", [taskId, requestId]).changes > 0;
    },

    /** Child tasks whose latest run has ended and was not yet reported to their parents. */
    finishedChildren(): { taskId: string; parentId: string; runId: string; status: string }[] {
      return db
        .query<{ id: string; parent_id: string; run_id: string; status: string }, []>(
          `SELECT t.id, t.parent_id, r.id AS run_id, r.status FROM tasks t
           JOIN runs r ON r.id = (SELECT id FROM runs WHERE task_id = t.id ORDER BY created_at DESC LIMIT 1)
           WHERE t.parent_id IS NOT NULL AND r.status IN ('done','error','aborted')
           AND NOT EXISTS (SELECT 1 FROM request_ids q WHERE q.task_id = t.parent_id AND q.request_id = 'child:' || r.id)`,
        )
        .all()
        .map((r) => ({ taskId: r.id, parentId: r.parent_id, runId: r.run_id, status: r.status }));
    },
  };
}
