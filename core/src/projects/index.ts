// Projects: create and rename, and moving a task or an app between them. A move changes only rows, since task and app folders are not inside their project.
import { MAX_PROJECT_NAME, projectFolder, type BulkResult } from "@cortex/shared";
import { UNCATEGORIZED, type Store, type Project } from "../store/index.ts";
import { freeSlug } from "../store/slug.ts";
import type { Box } from "../ports/box.ts";
import { NotAllowed } from "../lifecycle/index.ts";

export type Projects = ReturnType<typeof createProjects>;

export class Invalid extends Error {}

function cleanName(name: string): string {
  const n = name.normalize("NFC").replace(/\s+/g, " ").trim();
  if (!n) throw new Invalid("Give the project a name.");
  if (n.length > MAX_PROJECT_NAME) throw new Invalid(`Keep the name to at most ${MAX_PROJECT_NAME} characters.`);
  return n;
}

export function createProjects(o: { store: Store; box: Box }) {
  const { store, box } = o;

  /** The name tidied, and refused when another project has it: the agent and the pickers tell projects apart by name. */
  function freeName(name: string, self?: string): string {
    const n = cleanName(name);
    const other = store.projects().find((p) => p.id !== self && p.name.toLowerCase() === n.toLowerCase());
    if (other) throw new Invalid(`There is already a project named ${other.name}.`);
    return n;
  }

  const projects = {
    /** The row first, then its folder and `shared/`. */
    async create(name: string): Promise<Project> {
      const n = freeName(name);
      const slug = freeSlug(n, { fallback: "project", taken: store.slugTaken });
      const p = store.createProject({ slug, name: n });
      await box.fs({ op: "mkdir", cwd: ".", path: `${projectFolder(slug)}/shared` }).catch(() => {});
      return p;
    },

    /** Changes only the name; the folder keeps its slug. */
    rename(id: string, name: string): Project {
      const p = store.project(id);
      if (!p) throw new Invalid("No such project.");
      if (id === UNCATEGORIZED) throw new NotAllowed("The Uncategorized project cannot be renamed.");
      store.renameProject(id, freeName(name, id));
      return store.project(id)!;
    },

    /** Moves a task with its children. Refused while it runs, since a run keeps the connections and variables of the project it started in. */
    moveTask(taskId: string, projectId: string): void {
      const task = store.task(taskId);
      if (!task || !store.project(projectId)) throw new Invalid("No such task or project.");
      if (task.parentId) throw new NotAllowed("A child task moves with its parent.");
      if (task.projectId === projectId) return;
      const family = store.family(taskId);
      if (family.some((id) => ["queued", "running"].includes(store.liveRun(id)?.status ?? ""))) throw new NotAllowed("The task is running. Stop it or wait, then move it.");
      store.tx(() => store.moveTasks(family, projectId));
    },

    /** Each goes on alone, so a running task leaves the rest moved. */
    moveTasks(ids: string[], projectId: string): BulkResult {
      const failed: BulkResult["failed"] = [];
      for (const id of ids)
        try {
          projects.moveTask(id, projectId);
        } catch (e) {
          if (!(e instanceof NotAllowed || e instanceof Invalid)) throw e;
          failed.push({ name: store.task(id)?.title || "Untitled", error: e.message });
        }
      return { count: ids.length - failed.length, failed };
    },

    /** An app gets the new project's variables when it next starts. */
    moveApps(ids: string[], projectId: string): BulkResult {
      if (!store.project(projectId)) throw new Invalid("No such project.");
      const apps = ids.filter((id) => store.job(id)?.keep);
      for (const id of apps) store.moveApp(id, projectId);
      return { count: apps.length, failed: [] };
    },
  };
  return projects;
}
