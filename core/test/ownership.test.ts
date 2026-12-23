// Ownership: rows are the truth. Deleting a project or task leaves no row, process or folder; the reconciler removes what no row owns.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Subprocess } from "bun";
import { boxHttp } from "../src/adapters/boxHttp/index.ts";
import { folderOf } from "../src/loop/index.ts";
import { asked, cleanup, rig, settled, tempDir } from "./helpers.ts";

const count = (r: ReturnType<typeof rig>, table: string) => r.store.db.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table}${table === "tasks" ? " WHERE kind != 'home'" : ""}`).get()!.n;
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const root = tempDir();
let daemon: Subprocess<"ignore", "pipe", "inherit">;
let url = "";

beforeAll(async () => {
  // The token reaches the box as core gives it: in a file.
  const tokenFile = `${root}.token`;
  writeFileSync(tokenFile, "test-token");
  daemon = Bun.spawn(["bun", join(import.meta.dir, "../../box/src/main.ts")], {
    env: { ...process.env, BOX_ROOT: root, BOX_TOKEN_FILE: tokenFile, BOX_PORT: "0", BOX_IN_CONTAINER: "1" },
    stdout: "pipe",
    stderr: "inherit",
  });
  let out = "";
  const reader = daemon.stdout.getReader();
  while (!/listening on [^,]+:\d+/.test(out)) out += new TextDecoder().decode((await reader.read()).value);
  url = `http://${out.match(/listening on ([^,]+:\d+)/)![1]}`;
});
afterAll(() => {
  daemon.kill();
  cleanup(root);
  cleanup(`${root}.token`);
});

test("deleting a project in the real box leaves no row, process or folder", async () => {
  const box = boxHttp({ url, token: () => "test-token" });
  const r = rig([{ text: "hi" }], { box });
  const p = await r.projects.create("Taxes 2026");
  expect(p.slug).toBe("taxes-2026");
  expect(existsSync(join(root, "projects/taxes-2026/shared"))).toBe(true);
  const t = r.store.createTask({ model: "fake", projectId: p.id });
  r.send(t.id, "hello");
  await settled(r.store, t.id);
  const cwd = folderOf(r.store.task(t.id)!);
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
  expect(existsSync(join(root, "projects/taxes-2026"))).toBe(false);
  const trash = await box.fs({ op: "trashList" });
  expect(trash.entries.map((e) => e.path)).toContain("projects/taxes-2026");
  // The job's files go once the process is gone.
  await r.lifecycle.reconcile();
  expect((await box.jobs()).find((j) => j.id === "j_owned001")).toBeUndefined();
  r.close();
}, 20_000);

test("projects list Home first, then by their latest task, so the one in use is near the top", () => {
  let at = Date.now();
  const r = rig([], { now: () => (at += 1000) });
  const a = r.store.createProject({ slug: "alpha", name: "Alpha" });
  const b = r.store.createProject({ slug: "beta", name: "Beta" });
  r.store.createTask({ model: "fake", projectId: a.id });
  expect(r.store.projects().map((x) => x.slug)).toEqual(["home", "alpha", "beta"]);
  r.store.createTask({ model: "fake", projectId: b.id });
  expect(r.store.projects().map((x) => x.slug)).toEqual(["home", "beta", "alpha"]);
  r.close();
});

test("the Home project cannot be deleted", async () => {
  const r = rig([]);
  await expect(r.lifecycle.delete({ projects: ["p_home"] })).rejects.toThrow("cannot be deleted");
  r.close();
});

test("the reconciler kills processes and trashes folders no row owns, and puts a moved task's stray folder where it belongs", async () => {
  const r = rig([]);
  const p = await r.projects.create("Side");
  const kept = r.store.createTask({ model: "fake" });
  r.box.files.set(`projects/home/${kept.id}/a.txt`, "a");
  r.box.files.set("projects/home/t_gone/b.txt", "b");
  r.box.files.set("projects/home/shared/keep.txt", "k");
  r.box.files.set("projects/old-project/c.txt", "c");
  r.box.files.set(`projects/${p.slug}/notes/ignored.txt`, "not a task folder");
  r.box.strays.push({ pid: 5, pgid: 5, owner: { projectId: "p_home", taskId: "t_gone" } }, { pid: 6, pgid: 6, owner: { projectId: "p_home", taskId: kept.id } });
  // A move cut short: the row says Side, the folder is still in home.
  r.store.moveTasks([kept.id], p.id);

  const out = await r.lifecycle.reconcile();
  expect(out.killed).toEqual(["t_gone"]);
  expect(r.box.strays.map((s) => s.owner.taskId)).toEqual([kept.id]);
  expect(out.trashed.sort()).toEqual(["projects/home/t_gone", "projects/old-project"]);
  expect(r.box.files.has(`projects/${p.slug}/${kept.id}/a.txt`)).toBe(true);
  expect(r.box.files.has("projects/home/shared/keep.txt")).toBe(true);
  expect(r.box.files.has(`projects/${p.slug}/notes/ignored.txt`)).toBe(true);
  r.close();
});

test("deleting a task stops its jobs and trashes its folder; Trash restores into a place a row still owns", async () => {
  const r = rig([]);
  const t = r.store.createTask({ model: "fake" });
  const other = r.store.createTask({ model: "fake" });
  r.box.files.set(`projects/home/${t.id}/report.md`, "# r");
  r.box.files.set(`projects/home/${other.id}/keep.md`, "# k");
  await r.jobs.start(t, { id: "j_del00001", command: "serve", cwd: `projects/home/${t.id}` });
  await r.lifecycle.delete({ tasks: [t.id] });
  expect(r.box.killed).toContain(t.id);
  expect(r.box.boxJobs.get("j_del00001")?.running).toBe(false);
  expect(r.store.job("j_del00001")).toBeNull();
  const entry = r.box.trashed.find((e) => e.path === `projects/home/${t.id}`)!;
  expect(entry).toBeDefined();

  // Its task is gone, so it comes back under Home's shared folder instead of being trashed again.
  expect(await r.lifecycle.restore(entry.id)).toEqual({ path: `projects/home/shared/restored/${t.id}` });
  expect(r.box.files.get(`projects/home/shared/restored/${t.id}/report.md`)).toBe("# r");

  // A file from a task that still exists goes back where it was.
  const f = await r.lifecycle.trashFile(`projects/home/${other.id}/keep.md`);
  await expect(r.lifecycle.trashFile(`projects/home/${other.id}`)).rejects.toThrow("goes with its project or task");
  await expect(r.lifecycle.trashFile(".cortex/jobs/x.log")).rejects.toThrow("Only files under projects/");
  expect(await r.lifecycle.restore(f.id)).toEqual({ path: `projects/home/${other.id}/keep.md` });
  r.close();
});

test("moving a task renames its folder, leaves a notice in it and its children, and is refused while it runs or has running jobs", async () => {
  const r = rig([{ text: "x", gate: new Promise(() => {}) }]);
  const p = await r.projects.create("Research");
  const t = r.store.createTask({ model: "fake" });
  const child = r.store.createTask({ model: "fake", parentId: t.id, kind: "child" });
  r.box.files.set(`projects/home/${t.id}/n.md`, "n");
  await r.jobs.start(t, { id: "j_move0001", command: "serve", cwd: "x" });
  await expect(r.projects.moveTask(t.id, p.id)).rejects.toThrow("running jobs");
  await r.jobs.stop("j_move0001", "user");
  await r.projects.moveTask(t.id, p.id);
  expect(r.store.task(t.id)?.projectId).toBe(p.id);
  expect(r.store.job("j_move0001")?.projectId).toBe(p.id);
  expect(r.box.files.get(`projects/research/${t.id}/n.md`)).toBe("n");
  for (const id of [t.id, child.id]) expect(r.store.events(id).at(-1)).toMatchObject({ type: "notice", data: { source: "system", text: expect.stringContaining(`projects/research/${t.id}/`) } });
  r.send(t.id, "go");
  await asked(r.model, 1);
  await expect(r.projects.moveTask(t.id, "p_home")).rejects.toThrow("running");
  r.runner.stop(t.id);
  await r.runner.idle();
  r.close();
});

test("a renamed project keeps its folder", async () => {
  const r = rig([]);
  const p = await r.projects.create("Taxes");
  expect(r.projects.rename(p.id, "Finance")).toMatchObject({ name: "Finance", slug: "taxes" });
  await expect(r.projects.create("  ")).rejects.toThrow("Give the project a name");
  expect((await r.projects.create("Taxes")).slug).toBe("taxes-2");
  r.close();
});

test("a delete of projects and tasks together counts a task in a named project once, and Home in the list stops all of it", async () => {
  const r = rig([]);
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
  await r.close();
});
