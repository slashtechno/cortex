// Projects: create, rename and delete, and moving a task or an app between them. Folders follow rows, under the lifecycle lock.
import slugify from "@sindresorhus/slugify";
import { MAX_PROJECT_NAME, type BulkResult } from "@cortex/shared";
import type { Store, Project } from "../store/index.ts";
import type { Box } from "../ports/box.ts";
import { NotAllowed, type Lifecycle } from "../lifecycle/index.ts";

export type Projects = ReturnType<typeof createProjects>;

export class Invalid extends Error {}

function cleanName(name: string): string {
  const n = name.replace(/\s+/g, " ").trim();
  if (!n) throw new Invalid("Give the project a name.");
  if (n.length > MAX_PROJECT_NAME) throw new Invalid(`Keep the name to at most ${MAX_PROJECT_NAME} characters.`);
  return n;
}

export function createProjects(o: { store: Store; box: Box; lifecycle: Lifecycle }) {
  const { store, box, lifecycle } = o;

  const projects = {
    /** The row first, then its folder and `shared/`. */
    async create(name: string): Promise<Project> {
      const n = cleanName(name);
      const base = slugify(n) || "project";
      let slug = base;
      for (let i = 2; store.slugTaken(slug); i++) slug = `${base}-${i}`;
      const p = store.createProject({ slug, name: n });
      await box.fs({ op: "mkdir", cwd: ".", path: `projects/${slug}/shared` }).catch(() => {});
      return p;
    },

    /** Renames only; the folder keeps its slug, so nothing moves under running jobs. */
    rename(id: string, name: string): Project {
      const p = store.project(id);
      if (!p) throw new Invalid("No such project.");
      store.renameProject(id, cleanName(name));
      return store.project(id)!;
    },

    /** Moves a task (with its children) to another project: a rename of its folder, refused while it runs. */
    async moveTask(taskId: string, projectId: string): Promise<void> {
      const task = store.task(taskId);
      const to = store.project(projectId);
      if (!task || !to) throw new Invalid("No such task or project.");
      if (task.parentId) throw new NotAllowed("A child task moves with its parent.");
      if (task.projectId === projectId) return;
      const family = store.family(taskId);
      if (family.some((id) => ["queued", "running"].includes(store.liveRun(id)?.status ?? ""))) throw new NotAllowed("The task is running. Stop it or wait, then move it.");
      if (family.some((id) => store.jobs({ taskId: id, state: "running" }).length)) throw new NotAllowed("The task has running jobs. Stop them in the task or under Tasks, then move it.");
      await lifecycle.exclusive(async () => {
        const from = `projects/${task.projectSlug}/${task.id}`;
        const dest = `projects/${to.slug}/${task.id}`;
        const moved = await box.fs({ op: "move", cwd: ".", from, to: dest }).then(
          () => true,
          (e: { code?: string }) => {
            if (e.code === "not_found") return false;
            throw e;
          },
        );
        try {
          store.tx(() => {
            store.moveTasks(family, projectId);
            // Children work in the parent's folder, so each is told too.
            for (const id of family) store.append(id, "notice", { source: "system", text: `Moved to project ${to.name}. The task's files are now in ${dest}/.` });
          });
        } catch (e) {
          if (moved) await box.fs({ op: "move", cwd: ".", from: dest, to: from }).catch(() => {});
          throw e;
        }
        store.changed("file", dest);
      });
    },

    /** Each goes on alone, so a running task leaves the rest moved. */
    async moveTasks(ids: string[], projectId: string): Promise<BulkResult> {
      const failed: BulkResult["failed"] = [];
      for (const id of ids)
        await projects.moveTask(id, projectId).catch((e) => {
          if (!(e instanceof NotAllowed || e instanceof Invalid)) throw e;
          failed.push({ name: store.task(id)?.title || "Untitled", error: e.message });
        });
      return { count: ids.length - failed.length, failed };
    },

    /** Only the row: an app's folder is its own, and it gets the new project's variables when it next starts. */
    moveApps(ids: string[], projectId: string): BulkResult {
      if (!store.project(projectId)) throw new Invalid("No such project.");
      const apps = ids.filter((id) => store.job(id)?.keep);
      for (const id of apps) store.moveApp(id, projectId);
      return { count: apps.length, failed: [] };
    },
  };
  return projects;
}
