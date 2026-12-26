// Jobs, promotion, the file scan and Trash, against the daemon's app in process.
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ownerId, type BoxJob, type TrashEntry, type Proc } from "@cortex/shared";
import { createBoxApp } from "../src/app.ts";
import { headers, lives, testBox } from "./helpers.ts";

const { root, app, exec, pidIn } = testBox();
const owner = { taskId: "t_1" };
// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely in these tests
type Json = any;
const post = async (path: string, body: object): Promise<Json> => (await app.request(path, { method: "POST", headers, body: JSON.stringify(body) })).json();
const get = async (path: string): Promise<Json> => (await app.request(path, { headers })).json();
const job = async (id: string) => ((await get("/jobs")) as BoxJob[]).find((j) => j.id === id);

async function until<T>(f: () => Promise<T | undefined | false>, ms = 5000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) {
    const v = await f();
    if (v) return v;
  }
  throw new Error("timed out");
}

test("a background job writes its log and exit file, and is listed with its owner", async () => {
  await post("/jobs", { id: "j1", command: "echo one; sleep 0.3; echo two; exit 7", cwd: "tasks/t_1", owner });
  expect(await job("j1")).toMatchObject({ running: true, owner: { ...owner, jobId: "j1" }, exitCode: null });
  const done = await until(async () => ((await job("j1"))?.running === false ? job("j1") : false));
  expect(done).toMatchObject({ exitCode: 7, logBytes: 8 });
  expect(await Bun.file(join(root, ".cortex/jobs/j1.log.exit")).text()).toBe("7");
  expect(await get("/jobs/j1/log?from=4")).toEqual({ text: "two\n", from: 4, next: 8, size: 8 });
  expect(await get("/jobs/j1/log?from=-4")).toMatchObject({ text: "two\n", from: 4 });
  expect(await post("/jobs/forget", { ids: ["j1"] })).toEqual({ forgotten: ["j1"] });
  expect(await job("j1")).toBeUndefined();
});

test("a log read never splits a character", async () => {
  await post("/jobs", { id: "j2", command: "printf 'aé'", cwd: "t", owner });
  await until(async () => (await job("j2"))?.exitCode === 0);
  expect(await get("/jobs/j2/log?from=0&max=2")).toEqual({ text: "a", from: 0, next: 1, size: 3 });
});

test("stop ends the job's whole group; the exit file records the signal", async () => {
  await post("/jobs", { id: "j3", command: "sleep 30 & echo $! > pid; echo up; sleep 30", cwd: "t3", owner });
  // Bash loses a signal that lands as it starts the command; the kill after the grace period would then end it.
  await until(async () => (await get("/jobs/j3/log")).text === "up\n");
  expect(await post("/jobs/j3/stop", {})).toEqual({ stopped: true });
  const j = await until(async () => ((await job("j3"))?.running === false ? job("j3") : false));
  expect(j.exitCode).toBe(143);
  expect(lives(await pidIn("t3/pid"))).toBe(false);
  expect(await post("/jobs/j3/stop", {})).toEqual({ stopped: false });
});

test("a foreground command still running at promoteAfterMs keeps running as a job", async () => {
  const { result } = await exec({ id: "x1", command: "echo started; sleep 1.6; echo finished", cwd: "t4", owner, promoteAfterMs: 1000 });
  expect(result).toMatchObject({ promoted: true, exitCode: null });
  expect(result!.output).toBe("started\n");
  const j = await until(async () => ((await job("x1"))?.running === false ? job("x1") : false));
  expect(j.exitCode).toBe(0);
  expect((await get("/jobs/x1/log")).text).toBe("started\nfinished\n");
  // A command that ends in time leaves no job behind.
  expect((await exec({ id: "x2", command: "echo quick", cwd: "t4", owner, promoteAfterMs: 5000 })).result).toMatchObject({ exitCode: 0, output: "quick\n" });
  expect(await job("x2")).toBeUndefined();
});

test("the scan lists files a command created, changed or removed", async () => {
  await Bun.write(join(root, "t5/keep.txt"), "same");
  await Bun.write(join(root, "t5/old.txt"), "x");
  const { result } = await exec({ id: "x3", command: "echo new > new.txt; rm old.txt; mkdir -p sub node_modules/x; echo y > sub/a.md; echo z > node_modules/x/i.js", cwd: "t5", owner, scan: "." });
  expect(result!.filesChanged).toEqual(["t5/new.txt", "t5/old.txt", "t5/sub/a.md"]);
});

test("procs lists running jobs, and kill stops every process of the named tasks and apps only: an app one of the tasks started runs on", async () => {
  await post("/jobs", { id: "j4", command: "sleep 5", cwd: "t6", owner: { taskId: "t_gone" } });
  await post("/jobs", { id: "j5", command: "sleep 5", cwd: "t6", owner: { taskId: "t_kept" } });
  await post("/jobs", { id: "j6", command: "sleep 5", cwd: "t6", owner: {} });
  const procs = await get("/procs");
  expect(procs.map((p: Proc) => ownerId(p.owner))).toEqual(expect.arrayContaining(["t_gone", "t_kept", "j6"]));
  // Another box on the machine, as in tests run side by side, must not see them, or its sweep stops them.
  const other = createBoxApp({ root: join(root, "other"), token: () => "secret-token" });
  expect(await (await other.request("/procs", { headers })).json()).toEqual([]);
  const killed = await post("/kill", { ids: ["t_gone"] });
  expect(killed.pids).toHaveLength(1);
  await until(async () => (await job("j4"))?.running === false);
  expect((await job("j5"))?.running).toBe(true);
  expect((await job("j6"))?.running).toBe(true);
  expect((await post("/kill", { ids: ["j6"] })).pids).toHaveLength(1);
  await post("/jobs/j5/stop", {});
});

test("Trash keeps where an item came from; restore puts it back, beside a file that took its name", async () => {
  await Bun.write(join(root, "tasks/t_7/report.md"), "# hi");
  const e = await post("/fs", { op: "trash", cwd: "tasks", path: "t_7" });
  expect(e).toMatchObject({ path: "tasks/t_7", name: "t_7", type: "dir", size: 4 });
  expect(existsSync(join(root, "tasks/t_7"))).toBe(false);
  expect((await post("/fs", { op: "trashList" })).entries.map((x: TrashEntry) => x.id)).toContain(e.id);
  expect(await post("/fs", { op: "restore", id: e.id })).toEqual({ path: "tasks/t_7" });
  expect(await Bun.file(join(root, "tasks/t_7/report.md")).text()).toBe("# hi");
  const again = await post("/fs", { op: "trash", cwd: ".", path: "tasks/t_7/report.md" });
  await Bun.write(join(root, "tasks/t_7/report.md"), "new");
  expect(await post("/fs", { op: "restore", id: again.id })).toEqual({ path: "tasks/t_7/report (2).md" });
  expect(await Bun.file(join(root, "tasks/t_7/report.md")).text()).toBe("new");
  const moved = await post("/fs", { op: "trash", cwd: ".", path: "tasks/t_7/report (2).md" });
  expect(await post("/fs", { op: "restore", id: moved.id, to: "projects/p/shared/report.md" })).toEqual({ path: "projects/p/shared/report.md" });
  expect(await post("/fs", { op: "trash", cwd: ".", path: ".trash" })).toMatchObject({ error: { code: "invalid" } });
  await post("/fs", { op: "trash", cwd: ".", path: "projects/p/shared" });
  expect(await post("/fs", { op: "emptyTrash", before: Date.now() + 1 })).toEqual({ removed: 1 });
  expect((await post("/fs", { op: "trashList" })).entries).toEqual([]);
});

test("raw serves a file's bytes, one range of them for seeking media, and refuses folders", async () => {
  await Bun.write(join(root, "r/a.bin"), new Uint8Array([0, 1, 2]));
  const res = await app.request("/raw?path=r/a.bin", { headers });
  expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([0, 1, 2]));
  const part = await app.request("/raw?path=r/a.bin", { headers: { ...headers, range: "bytes=1-" } });
  expect([part.status, part.headers.get("content-range"), [...new Uint8Array(await part.arrayBuffer())]]).toEqual([206, "bytes 1-2/3", [1, 2]]);
  // A range past the end gets the whole file, which a server may always send.
  expect((await app.request("/raw?path=r/a.bin", { headers: { ...headers, range: "bytes=9-" } })).status).toBe(200);
  expect((await app.request("/raw?path=r", { headers })).status).toBe(409);
  expect((await app.request("/raw?path=../x", { headers })).status).toBe(400);
});

test("a folder's zip holds its files and not tool output, and only a folder in the workspace has one", async () => {
  await Bun.write(join(root, "z/my [app]/a.txt"), "hello");
  await Bun.write(join(root, "z/my [app]/.cortex/out/log"), "tool output");
  const zipped = (cwd: string, folders: string[]) => app.request("/zip", { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ cwd, folders }) });
  // A task that made no files has no folder.
  const zip = Buffer.from(await (await zipped("z", ["my [app]", "gone"])).arrayBuffer());
  await Bun.write(join(root, "z.zip"), zip);
  const read = (...a: string[]) => Bun.spawnSync(["unzip", ...a], { cwd: root }).stdout.toString();
  expect(read("-Z1", "z.zip")).not.toContain(".cortex");
  expect(read("-p", "z.zip")).toContain("hello");
  expect((await zipped(".", ["z.zip"])).status).toBe(409);
  expect((await zipped(".", ["../x"])).status).toBe(400);
});

test("what a command leaves running ends with it, and its output says so; another job's process is left alone", async () => {
  await post("/jobs", { id: "k1", command: "sleep 30", cwd: "t7", owner });
  const { result } = await exec({ id: "k2", command: "sleep 30 & echo $! > pid; echo hi", cwd: "t7", owner });
  expect(result).toMatchObject({ exitCode: 0, output: "hi\n\n[Stopped what this command left running]\n" });
  expect(lives(await pidIn("t7/pid"))).toBe(false);
  // Its files go too, so no ended job stays listed.
  expect(await job("k2")).toBeUndefined();
  expect((await job("k1"))?.running).toBe(true);
  await post("/jobs/k1/stop", {});
});

test("a job runs until its leftovers are stopped, so a restart under its id is not stopped with them", async () => {
  await post("/jobs", { id: "k3", command: "test -e again && exec sleep 30; touch again; (trap '' TERM; sleep 30) & exit 3", cwd: "t8", owner });
  await until(async () => (await job("k3"))?.exitCode === 3);
  expect((await job("k3"))?.running).toBe(true);
  expect(await post("/jobs/k3/restart", {})).toMatchObject({ error: { code: "exists" } });
  await until(async () => (await job("k3"))?.running === false);
  await post("/jobs/k3/restart", {});
  await Bun.sleep(1500);
  expect((await job("k3"))?.running).toBe(true);
  await post("/jobs/k3/stop", {});
});

test("a stopped job's processes are told once, get the whole grace to shut down, and are not reported as left behind", async () => {
  await post("/jobs", { id: "k5", command: "(trap 'echo term; sleep 0.8; echo clean; exit' TERM; echo up; while :; do sleep 0.1; done) & sleep 30", cwd: "t10", owner });
  const log = async () => (await get("/jobs/k5/log?from=0&max=1000")).text as string;
  await until(async () => (await log()).includes("up"));
  await post("/jobs/k5/stop", {});
  await until(async () => (await job("k5"))?.running === false);
  // The shell adds its own "Terminated" line for the sleep it was in.
  expect((await log()).split("\n").filter((l) => l && !l.startsWith("Terminated"))).toEqual(["up", "term", "clean"]);
});

test("a leftover that carries no tag is still found by its group", async () => {
  await exec({ id: "k6", command: "env -i /bin/sleep 30 & echo $! > pid", cwd: "t11", owner });
  expect(lives(await pidIn("t11/pid"))).toBe(false);
});

test.skipIf(process.platform !== "linux")("a process that left its command's group with setsid ends with it too", async () => {
  await exec({ id: "k4", command: "setsid sh -c 'echo $$ > pid; exec sleep 30' & sleep 0.3", cwd: "t9", owner });
  expect(lives(await pidIn("t9/pid"))).toBe(false);
});
