// Delete, the reconciler, Trash and retention. Rows are the truth; the box converges to them.
import { posix } from "node:path";
import { APPS, createTurns, DAY_MS, ownerId, PROJECTS, projectFolder, TASKS, taskFolder, type Impact, type Owned, type TrashEntry } from "@cortex/shared";
import { HOME_PROJECT, type Store } from "../store/index.ts";
import { numbered, type Box } from "../ports/box.ts";
import { confine, parts, Refused } from "./paths.ts";
import { createFiles } from "./files.ts";

export { Refused, confine } from "./paths.ts";
export type Lifecycle = ReturnType<typeof createLifecycle>;

const RESTORED = "shared/restored";
// Names tried for a restored item beside one that exists ("a (2).txt" and on) before giving up.
const RESTORE_NAMES = 20;

export class NotAllowed extends Error {}

export function createLifecycle(o: {
  store: Store;
  box: Box;
  trashDays: () => number;
  /** Days a scheduled run the user never wrote in is kept. */
  runDays: () => number;
  /** Aborts live loops of these tasks and waits for them. */
  halt: (taskIds: string[]) => Promise<void>;
  /** These tasks are gone: whatever outside the store still names them lets go. */
  forget: (taskIds: string[]) => void;
  now: () => number;
}) {
  const { store, box, now } = o;
  // The reconciler, deletes and Trash all rearrange folders, so they never interleave.
  const exclusive = createTurns();
  const fileChanged = (path: string) => store.changed("file", path);

  /** A path the user may move, copy or trash: never a folder that goes with a row, which is a project's own, its shared/, a task's or an app's. */
  function free(path: string): string {
    const p = confine(path);
    const { root, owner, rest } = parts(p);
    const freeApp = root === APPS && owner && !store.appByName(owner);
    if (!freeApp && (!rest.length || (root === PROJECTS && rest.join() === "shared"))) throw new Refused("This folder goes with its project, task or app. Move or delete that instead.");
    return p;
  }

  /** Kills processes and trashes folders that no row owns. Callers hold the lock. */
  async function converge(): Promise<{ killed: string[]; trashed: string[]; forgot: string[] }> {
    // Folders are listed before rows are read: a folder is only made after its row, so one seen here with no row lost it.
    const dirsIn = (path: string) =>
      box.fs({ op: "list", cwd: ".", path }).then(
        (l) => l.entries.filter((e) => e.type === "dir").map((e) => e.name),
        () => [] as string[],
      );
    const projectDirs = await dirsIn(PROJECTS);
    const taskDirs = await dirsIn(TASKS);
    const procs = await box.procs();
    const boxJobs = await box.jobs();

    const taskIds = store.taskIds();
    const slugs = new Set(store.projects().map((p) => p.slug));
    const jobIds = store.jobIds();

    const killed = [...new Set(procs.map((p) => ownerId(p.owner)).filter((id) => !taskIds.has(id) && !jobIds.has(id)))];
    if (killed.length) await box.kill(killed);
    // Ended jobs with no row: their task was deleted or their row expired, so only files are left.
    const forgot = boxJobs.filter((j) => !j.running && !jobIds.has(j.id)).map((j) => j.id);
    if (forgot.length) await box.forgetJobs(forgot);

    const trashed: string[] = [];
    // A schedule reads its source in a folder named by the schedule, so only names of tasks count.
    for (const path of [...projectDirs.filter((slug) => !slugs.has(slug)).map(projectFolder), ...taskDirs.filter((id) => id.startsWith("t_") && !taskIds.has(id)).map((id) => `${TASKS}/${id}`)])
      await box.fs({ op: "trash", cwd: ".", path }).then(
        () => (trashed.push(path), fileChanged(path)),
        () => {},
      );
    return { killed, trashed, forgot };
  }

  /** The rows a delete names; one already gone is left out, and a task in a named project goes with it. */
  function named(what: Owned) {
    const projects = (what.projects ?? []).flatMap((id) => store.project(id) ?? []);
    const tasks = (what.tasks ?? []).flatMap((id) => store.task(id) ?? []).filter((t) => !projects.some((p) => p.id === t.projectId));
    const families = [...new Set(tasks.flatMap((t) => store.family(t.id)))];
    return { projects, tasks, families, ids: [...families, ...projects.flatMap((p) => store.taskIdsIn(p.id))] };
  }

  // Where a restored item may go: back where it was if a row still owns that place, otherwise into a shared folder.
  function restoreTarget(origin: string, name: string): string {
    const { root, owner, rest } = parts(origin);
    if (root === APPS) return origin;
    const projects = store.projects();
    const project = root === PROJECTS && projects.find((p) => p.slug === owner);
    if (rest.length && (project || (root === TASKS && owner && store.task(owner)))) return origin;
    return `${projectFolder((project || projects.find((p) => p.id === HOME_PROJECT)!).slug)}/${RESTORED}/${name}`;
  }

  const life = {
    exclusive,
    ...createFiles({ store, box, free, exclusive, fileChanged }),

    reconcile: () => exclusive(converge),

    /** All of it or nothing. `deleteNotes`: the notes the named tasks' calls saved are deleted too; otherwise they stay, unlinked. */
    async delete(what: Owned, opts: { deleteNotes?: boolean } = {}) {
      const { projects, tasks, families, ids } = named(what);
      if (projects.some((p) => p.isHome)) throw new NotAllowed("The Home project cannot be deleted.");
      if (!projects.length && !tasks.length) return;
      await o.halt(ids);
      await exclusive(async () => {
        const folders = projects.map((p) => store.projectFolders(p));
        store.tx(() => {
          if (opts.deleteNotes) for (const n of store.notesFrom(families)) store.deleteNote(n.id);
          for (const t of tasks) store.deleteTask(t.id);
          for (const p of projects) store.deleteProject(p.id);
        });
        o.forget(ids);
        // A project and its tasks go to Trash as one item.
        for (const [own, ...taskFolders] of folders) for (const from of taskFolders) await box.fs({ op: "move", cwd: ".", from, to: `${own}/${posix.basename(from)}` }).catch(() => {});
        // The rows are gone, so the delete is done: with the box away, the reconciler's next pass removes the files.
        await converge().catch((e) => console.error(`core: files of what was deleted go later: ${e instanceof Error ? e.message : e}`));
      });
    },

    async impact(what: Owned): Promise<Impact> {
      const { projects, tasks, families, ids } = named(what);
      const folders = [...projects.flatMap((p) => store.projectFolders(p)), ...tasks.filter((t) => !t.parentId).map(taskFolder)];
      const { files, bytes } = await box.fs({ op: "usage", cwd: ".", paths: folders }).catch(() => ({ files: 0, bytes: 0 }));
      return {
        tasks: ids.length,
        apps: store.apps().flatMap((a) => (projects.some((p) => p.id === a.projectId) || (a.taskId && ids.includes(a.taskId)) ? [a.name!] : [])),
        runningJobs: store.jobs({ state: "running" }).filter((j) => !j.keep && j.taskId && ids.includes(j.taskId)).length,
        files,
        bytes,
        notes: store.notesFrom(families).length,
      };
    },

    /** Moves a file or folder to Trash. One that goes with a row cannot be trashed while the row exists. */
    trashFile: (path: string) =>
      exclusive(async () => {
        const p = free(path);
        const e = await box.fs({ op: "trash", cwd: ".", path: p });
        fileChanged(p);
        return e;
      }),

    async trashList(): Promise<{ entries: TrashEntry[]; bytes: number }> {
      return box.fs({ op: "trashList" });
    },

    restore: (id: string) =>
      exclusive(async () => {
        const e = (await box.fs({ op: "trashList" })).entries.find((x) => x.id === id);
        if (!e) throw new Refused("That item is no longer in Trash.");
        const target = restoreTarget(e.path, e.name);
        for (let n = 1; n <= RESTORE_NAMES; n++) {
          const to = numbered(target, n);
          try {
            const r = await box.fs({ op: "restore", id, to });
            fileChanged(r.path);
            return r;
          } catch (err) {
            if ((err as { code?: string }).code !== "exists") throw err;
          }
        }
        throw new Refused("Too many items already have that name. Rename one and try again.");
      }),

    emptyTrash: (id?: string) =>
      exclusive(async () => {
        const r = await box.fs({ op: "emptyTrash", ...(id ? { id } : {}) });
        fileChanged(".trash");
        return r;
      }),

    /** Lets go of what is past its days: devices, unanswered scheduled runs and Trash. Backups prune themselves as they are made. */
    async retention() {
      store.sweepDevices();
      // Notes a run saved stay, unlinked, as when the user deletes a task and keeps its notes.
      await life.delete({ tasks: store.staleRuns(now() - o.runDays() * DAY_MS) });
      const trash = await exclusive(() => box.fs({ op: "emptyTrash", before: now() - o.trashDays() * DAY_MS })).catch(() => ({ removed: 0 }));
      if (trash.removed) fileChanged(".trash");
      return { trash: trash.removed };
    },
  };
  return life;
}
