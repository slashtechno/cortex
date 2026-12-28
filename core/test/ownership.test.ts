// Ownership: rows are the truth. Deleting a project or task leaves no row, process or folder; the reconciler removes what no row owns.
import { afterAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { taskFolder } from "@cortex/shared";
import { startBox } from "./box.ts";
import { asked, rig, settled } from "./helpers.ts";

const count = (r: ReturnType<typeof rig>, table: string) => r.store.db.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table}`).get()!.n;
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const { root, box, stop } = await startBox();
afterAll(stop);

test("deleting a project in the real box leaves no row, process or folder", async () => {
  await using r = rig([{ text: "hi" }], { box });
  const p = await r.projects.create("Taxes 2026");
  expect(p.slug).toBe("taxes-2026");
  expect(existsSync(join(root, "projects/taxes-2026/shared"))).toBe(true);
  const t = r.store.createTask({ model: "fake", projectId: p.id });
  r.send(t.id, "hello");
  await settled(r.store, t.id);
  const cwd = taskFolder(r.store.task(t.id)!);
  await r.jobs.start(r.store.task(t.id)!, { id: "j_owned001", command: "sleep 30", cwd });
  await box.fs({ op: "write", cwd, path: "notes.md", content: "# notes" });
  const pid = (await box.jobs()).find((j) => j.id === "j_owned001")!.pid;
  expect(alive(pid)).toBe(true);
  expect(await r.lifecycle.impact({ projects: [p.id] })).toMatchObject({ tasks: 1, runningJobs: 1, files: 1, bytes: 7 });

  await r.lifecycle.delete({ projects: [p.id] });

  for (const table of ["tasks", "runs", "events", "jobs", "request_ids"]) expect([table, count(r, table)]).toEqual([table, 0]);
  expect(r.store.projects().map((x) => x.slug)).toEqual(["home"]);
  // It is told to stop, and killed after a grace period.
  for (let i = 0; i < 60 && alive(pid); i++) await Bun.sleep(50);
  expect(alive(pid)).toBe(false);
  expect((await box.procs()).filter((x) => x.owner.taskId === t.id)).toEqual([]);
  expect([existsSync(join(root, "projects/taxes-2026")), existsSync(join(root, cwd))]).toEqual([false, false]);
  const trash = await box.fs({ op: "trashList" });
  // One item, which brings its tasks' files back with it.
  expect(trash.entries.map((e) => e.path)).toEqual(["projects/taxes-2026"]);
  await r.lifecycle.restore(trash.entries[0]!.id);
  expect(existsSync(join(root, `projects/home/shared/restored/taxes-2026/${t.id}/notes.md`))).toBe(true);
  // The job's files go once the process is gone.
  await r.lifecycle.reconcile();
  expect((await box.jobs()).find((j) => j.id === "j_owned001")).toBeUndefined();
}, 20_000);

test("projects list Uncategorized first, then by their latest task, so the one in use is near the top", async () => {
  let at = Date.now();
  await using r = rig([], { now: () => (at += 1000) });
  const a = r.store.createProject({ slug: "alpha", name: "Alpha" });
  const b = r.store.createProject({ slug: "beta", name: "Beta" });
  r.store.createTask({ model: "fake", projectId: a.id });
  expect(r.store.projects().map((x) => x.slug)).toEqual(["home", "alpha", "beta"]);
  r.store.createTask({ model: "fake", projectId: b.id });
  expect(r.store.projects().map((x) => x.slug)).toEqual(["home", "beta", "alpha"]);
});

test("the Uncategorized project cannot be deleted", async () => {
  await using r = rig([]);
  await expect(r.lifecycle.delete({ projects: ["p_home"] })).rejects.toThrow("cannot be deleted");
});

test("the reconciler kills processes and trashes folders no row owns", async () => {
  await using r = rig([]);
  const p = await r.projects.create("Side");
  const kept = r.store.createTask({ model: "fake" });
  r.box.files.set(`tasks/${kept.id}/a.txt`, "a");
  r.box.files.set("tasks/t_gone/b.txt", "b");
  r.box.files.set("projects/home/shared/keep.txt", "k");
  r.box.files.set("projects/old-project/c.txt", "c");
  r.box.files.set(`projects/${p.slug}/notes/ignored.txt`, "not a task folder");
  r.box.strays.push({ pid: 5, pgid: 5, owner: { taskId: "t_gone" } }, { pid: 6, pgid: 6, owner: { taskId: kept.id } });
  const out = await r.lifecycle.reconcile();
  expect(out.killed).toEqual(["t_gone"]);
  expect(r.box.strays.map((s) => s.owner.taskId)).toEqual([kept.id]);
  expect(out.trashed.sort()).toEqual(["projects/old-project", "tasks/t_gone"]);
  expect(r.box.files.has(`tasks/${kept.id}/a.txt`)).toBe(true);
  expect(r.box.files.has("projects/home/shared/keep.txt")).toBe(true);
  expect(r.box.files.has(`projects/${p.slug}/notes/ignored.txt`)).toBe(true);
});

test("deleting a task stops its jobs and trashes its folder; Trash restores into a place a row still owns", async () => {
  await using r = rig([]);
  const t = r.store.createTask({ model: "fake" });
  const other = r.store.createTask({ model: "fake" });
  r.box.files.set(`tasks/${t.id}/report.md`, "# r");
  r.box.files.set(`tasks/${other.id}/keep.md`, "# k");
  await r.jobs.start(t, { id: "j_del00001", command: "serve", cwd: `tasks/${t.id}` });
  await r.lifecycle.delete({ tasks: [t.id] });
  expect(r.box.killed).toContain(t.id);
  expect(r.box.boxJobs.get("j_del00001")?.running).toBe(false);
  expect(r.store.job("j_del00001")).toBeNull();
  const entry = r.box.trashed.find((e) => e.path === `tasks/${t.id}`)!;
  expect(entry).toBeDefined();

  // Its task is gone, so it comes back under Uncategorized's shared folder instead of being trashed again.
  expect(await r.lifecycle.restore(entry.id)).toEqual({ path: `projects/home/shared/restored/${t.id}` });
  expect(r.box.files.get(`projects/home/shared/restored/${t.id}/report.md`)).toBe("# r");

  // A file from a task that still exists goes back where it was.
  const f = await r.lifecycle.trashFile(`tasks/${other.id}/keep.md`);
  await expect(r.lifecycle.trashFile(`tasks/${other.id}`)).rejects.toThrow("goes with its project, task or app");
  await expect(r.lifecycle.trashFile(".cortex/jobs/x.log")).rejects.toThrow("Only files of projects");
  expect(await r.lifecycle.restore(f.id)).toEqual({ path: `tasks/${other.id}/keep.md` });
});

test("moving a task takes its children along, leaves its files and commands alone, and is refused while it runs", async () => {
  await using r = rig([{ text: "x", gate: new Promise(() => {}) }]);
  const p = await r.projects.create("Research");
  const t = r.store.createTask({ model: "fake" });
  const child = r.store.createTask({ model: "fake", parentId: t.id, kind: "child" });
  await r.jobs.start(t, { id: "j_move0001", command: "serve", cwd: "x" });
  r.projects.moveTask(t.id, p.id);
  expect([t.id, child.id].map((id) => r.store.task(id)?.projectId)).toEqual([p.id, p.id]);
  expect(r.store.job("j_move0001")).toMatchObject({ projectId: p.id, state: "running" });
  r.send(t.id, "go");
  await asked(r.model, 1);
  expect(() => r.projects.moveTask(t.id, "p_home")).toThrow("running");
  r.runner.stop(t.id);
  await r.runner.idle();
});

test("a renamed project keeps its folder, and no two projects share a name", async () => {
  await using r = rig([]);
  const p = await r.projects.create("Taxes");
  expect(r.projects.rename(p.id, "Finance")).toMatchObject({ name: "Finance", slug: "taxes" });
  await expect(r.projects.create("  ")).rejects.toThrow("Give the project a name");
  expect((await r.projects.create("Taxes")).slug).toBe("taxes-2");
  await expect(r.projects.create("uncategorized")).rejects.toThrow("already a project named Uncategorized");
  expect(() => r.projects.rename(p.id, "taxes")).toThrow("already a project named Taxes");
  expect(r.projects.rename(p.id, "FINANCE").name).toBe("FINANCE");
});

test("a delete of projects and tasks together counts a task in a named project once, and Uncategorized in the list stops all of it", async () => {
  await using r = rig([]);
  const p = await r.projects.create("Garden");
  const make = (projectId: string) => r.store.createTask({ projectId, model: "fake" });
  const [inside, outside, kept] = [make(p.id), make("p_home"), make("p_home")];
  const what = { projects: [p.id], tasks: [inside.id, outside.id, "t_gone"] };
  expect(await r.lifecycle.impact(what)).toMatchObject({ tasks: 2 });
  await expect(r.lifecycle.delete({ ...what, projects: [p.id, "p_home"] })).rejects.toThrow("cannot be deleted");
  expect(r.store.tasks()).toHaveLength(3);
  await r.lifecycle.delete(what);
  expect(r.store.tasks().map((t) => t.id)).toEqual([kept.id]);
  expect(r.store.project(p.id)).toBeNull();
});
