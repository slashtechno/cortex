// Delete, the reconciler, Trash and retention. Rows are the truth; the box converges to them.
import { DAY_MS, type Impact, type TrashEntry } from "@cortex/shared";
import type { Store } from "../store/index.ts";
import type { Box } from "../ports/box.ts";
import { createMutex } from "./mutex.ts";
import { confine, isTaskDir, parts, PROJECTS, Refused } from "./paths.ts";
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
  /** Expires a pending action through the gate, so its run moves on. */
  expire: (actionId: string) => void;
  now: () => number;
}) {
  const { store, box } = o;
  const { now } = o;
  const exclusive = createMutex();
  const fileChanged = (path: string) => store.changed("file", path);

  /** Kills processes and trashes folders that no row owns. Callers hold the lock. */
  async function converge(): Promise<{ killed: string[]; trashed: string[]; forgot: string[] }> {
    // Folders are listed before rows are read: a folder is only made after its row, so one seen here with no row lost it.
    const projectDirs = await box.fs({ op: "list", cwd: ".", path: PROJECTS }).then(
      (l) => l.entries.filter((e) => e.type === "dir").map((e) => e.name),
      () => [] as string[],
    );
    const taskDirs = new Map<string, string[]>();
    for (const slug of projectDirs)
      taskDirs.set(
        slug,
        await box.fs({ op: "list", cwd: ".", path: `${PROJECTS}/${slug}` }).then(
          (l) => l.entries.filter((e) => e.type === "dir" && isTaskDir(e.name)).map((e) => e.name),
          () => [],
        ),
      );
    const procs = await box.procs();
    const boxJobs = await box.jobs();

    const folders = store.taskFolders();
    const slugs = new Set(store.projects().map((p) => p.slug));
    const jobIds = store.jobIds();

    const killed = [...new Set(procs.map((p) => p.owner.taskId).filter((id) => !folders.has(id)))];
    if (killed.length) await box.kill(killed);
    // Ended jobs with no row: their task was deleted or their row expired, so only files are left.
    const forgot = boxJobs.filter((j) => !j.running && !jobIds.has(j.id)).map((j) => j.id);
    if (forgot.length) await box.forgetJobs(forgot);

    const trashed: string[] = [];
    const toTrash = async (path: string) => {
      await box.fs({ op: "trash", cwd: ".", path }).then(
        () => (trashed.push(path), fileChanged(path)),
        () => {},
      );
    };
    for (const slug of projectDirs) {
      if (!slugs.has(slug)) {
        await toTrash(`${PROJECTS}/${slug}`);
        continue;
      }
      for (const id of taskDirs.get(slug) ?? []) {
        const home = folders.get(id);
        if (!home) await toTrash(`${PROJECTS}/${slug}/${id}`);
        // A folder left behind by a move that was cut short goes where its task now is.
        else if (home !== slug) await box.fs({ op: "move", cwd: ".", from: `${PROJECTS}/${slug}/${id}`, to: `${PROJECTS}/${home}/${id}` }).catch(() => {});
      }
    }
    return { killed, trashed, forgot };
  }

  async function impactOf(taskIds: string[], folders: string[]): Promise<Impact> {
    const ids = new Set(taskIds);
    const jobs = store.jobs().filter((j) => j.taskId && ids.has(j.taskId));
    let files = 0;
    let bytes = 0;
    for (const f of folders) {
      const u = await box.fs({ op: "usage", cwd: ".", path: f }).catch(() => ({ files: 0, bytes: 0 }));
      files += u.files;
      bytes += u.bytes;
    }
    return { tasks: taskIds.length, jobs: jobs.length, runningJobs: jobs.filter((j) => j.state === "running").length, files, bytes };
  }

  // Where a restored item may go: back where it was if a row still owns that place, otherwise into a shared folder.
  function restoreTarget(origin: string, name: string): string {
    const { slug, rest } = parts(origin);
    const projects = store.projects();
    const project = projects.find((p) => p.slug === slug);
    const fallback = `${PROJECTS}/${project?.slug ?? "home"}/${RESTORED}/${name}`;
    if (!project || !rest.length) return fallback;
    if (rest[0] === "shared") return origin;
    const at = store.taskFolders().get(rest[0]!);
    if (!at || !isTaskDir(rest[0]!)) return fallback;
    return [PROJECTS, at, ...rest].join("/");
  }

  const life = {
    exclusive,
    ...createFiles({ store, box, exclusive, fileChanged }),

    reconcile: () => exclusive(converge),

    /** `deleteNotes`: the notes its calls saved are deleted too; otherwise they stay, unlinked. */
    async deleteTask(taskId: string, opts: { deleteNotes?: boolean } = {}) {
      const ids = store.family(taskId);
      await o.halt(ids);
      await exclusive(async () => {
        store.tx(() => {
          if (opts.deleteNotes) for (const n of store.notesFrom(ids)) store.deleteNote(n.id);
          store.deleteTask(taskId);
        });
        await converge();
      });
    },

    async deleteProject(projectId: string) {
      const p = store.project(projectId);
      if (!p) return false;
      if (p.isHome) throw new NotAllowed("The Home project cannot be deleted.");
      await o.halt(store.taskIdsIn(projectId));
      await exclusive(async () => {
        store.tx(() => store.deleteProject(projectId));
        await converge();
      });
      return true;
    },

    async taskImpact(taskId: string): Promise<Impact> {
      const t = store.task(taskId);
      const ids = store.family(taskId);
      return { ...(await impactOf(ids, t && !t.parentId ? [`${PROJECTS}/${t.projectSlug}/${t.id}`] : [])), notes: store.notesFrom(ids).length };
    },

    async projectImpact(projectId: string): Promise<Impact> {
      const p = store.project(projectId);
      return impactOf(store.taskIdsIn(projectId), p ? [`${PROJECTS}/${p.slug}`] : []);
    },

    /** Moves a file or folder under projects/ to Trash. A task or project folder cannot be trashed while its row exists. */
    trashFile: (path: string) =>
      exclusive(async () => {
        const p = confine(path);
        const { slug, rest } = parts(p);
        if (!slug || (rest.length === 1 && (isTaskDir(rest[0]!) || rest[0] === "shared")) || rest.length === 0)
          throw new Refused("A project, shared or task folder goes with its project or task. Delete that instead.");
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
          const to = n === 1 ? target : target.replace(/(\.[^./]+)?$/, ` (${n})$1`);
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

    /** The one place `expires_at` is acted on: devices, pending actions, finished jobs, unanswered scheduled runs and Trash. */
    async retention() {
      store.sweepDevices();
      for (const a of store.dueActions()) o.expire(a.id);
      const jobs = store.deleteExpiredJobs();
      // Notes a run saved stay, unlinked, as when the user deletes a task and keeps its notes.
      for (const id of store.staleRuns(now() - o.runDays() * DAY_MS)) await life.deleteTask(id);
      const trash = await exclusive(() => box.fs({ op: "emptyTrash", before: now() - o.trashDays() * DAY_MS })).catch(() => ({ removed: 0 }));
      if (trash.removed) fileChanged(".trash");
      return { jobs: jobs.length, trash: trash.removed };
    },
  };
  return life;
}
