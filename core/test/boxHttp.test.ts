// The boxHttp adapter against the real box daemon in its own process, and a Strict approval that runs a real command.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Subprocess } from "bun";
import { boxHttp } from "../src/adapters/boxHttp/index.ts";
import { BoxError } from "../src/ports/box.ts";
import { cleanup, pendingAction, rig, settled, tempDir, waiting } from "./helpers.ts";

const root = tempDir();
let daemon: Subprocess<"ignore", "pipe", "inherit">;
let url = "";
const owner = { projectId: "p_home", taskId: "t_box" };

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

test("exec streams output and returns the result; files round-trip; errors keep their code", async () => {
  const box = boxHttp({ url, token: () => "test-token" });
  const chunks: string[] = [];
  const r = await box.exec(
    { id: "x1", command: "echo one; echo two >&2; exit 4", cwd: "projects/home/t_box", owner, keepBytes: 1000 },
    { signal: new AbortController().signal, onOutput: (t) => chunks.push(t) },
  );
  expect(r).toMatchObject({ exitCode: 4, timedOut: false });
  expect(chunks.join("")).toContain("one");
  expect(await box.fs({ op: "write", cwd: "projects/home/t_box", path: "a/b.txt", content: "hi" })).toMatchObject({ created: true, size: 2 });
  expect(await box.fs({ op: "read", cwd: "projects/home/t_box", path: "a/b.txt" })).toMatchObject({ text: "hi" });
  const missing = await box.fs({ op: "read", cwd: ".", path: "nope" }).catch((e) => e);
  expect(missing).toBeInstanceOf(BoxError);
  expect(missing.code).toBe("not_found");
  const outside = await box.fs({ op: "read", cwd: ".", path: "../../etc/passwd" }).catch((e) => e);
  expect(outside.code).toBe("outside_root");
  expect(await box.health()).toMatchObject({ ok: true });
  expect(Array.isArray(await box.listeners())).toBe(true);
});

test("a wrong token is refused", async () => {
  const bad = boxHttp({ url, token: () => "wrong" });
  expect((await bad.fs({ op: "list", cwd: ".", path: "." }).catch((e) => e)).code).toBe("permission_denied");
});

test("aborting exec kills the command", async () => {
  const box = boxHttp({ url, token: () => "test-token" });
  const ctl = new AbortController();
  const p = box.exec({ id: "x2", command: "sleep 2; touch survived", cwd: "kill", owner, keepBytes: 1000 }, { signal: ctl.signal }).catch((e) => e);
  await Bun.sleep(300);
  ctl.abort();
  await p;
  await Bun.sleep(2300);
  expect(existsSync(join(root, "kill/survived"))).toBe(false);
}, 10_000);

test("Strict end to end: the command runs in the real box only after approval", async () => {
  const box = boxHttp({ url, token: () => "test-token" });
  const r = rig([{ text: "", calls: [{ tool: "bash", args: { command: "echo approved > proof.txt && cat proof.txt" } }] }, { text: "done" }], { box });
  const t = r.store.createTask({ model: "fake" });
  r.tasks.submit(t.id, { text: "go", requestId: "req-box-1" });
  const v = await waiting(r.store, t.id);
  const file = join(root, "projects/home", t.id, "proof.txt");
  expect(existsSync(file)).toBe(false);
  r.runner.decide(pendingAction(v), "approve");
  const done = await settled(r.store, t.id);
  expect(readFileSync(file, "utf8")).toBe("approved\n");
  // The scan around the command lists the file it wrote.
  expect(done.items.find((i) => i.kind === "tool")).toMatchObject({ state: "ok", output: "approved", filesChanged: [`projects/home/${t.id}/proof.txt`] });
  r.close();
});

test("in the real box, a command past the promotion time becomes a job whose end is told once", async () => {
  const box = boxHttp({ url, token: () => "test-token" });
  const r = rig([{ text: "", calls: [{ tool: "bash", args: { command: "echo begin; sleep 0.6; echo end" } }] }, { text: "running" }, { text: "finished" }], { box, promoteAfterMs: 150 });
  const t = r.store.createTask({ model: "fake" });
  r.tasks.submit(t.id, { text: "go", requestId: "req-box-2" });
  r.runner.decide(pendingAction(await waiting(r.store, t.id)), "approve");
  const v = await settled(r.store, t.id);
  const item = v.items.find((i) => i.kind === "tool");
  expect(item).toMatchObject({ output: expect.stringContaining("begin"), job: { state: "running" } });
  const id = item?.kind === "tool" ? item.job!.id : "";
  for (let i = 0; i < 40 && r.store.job(id)?.state === "running"; i++) {
    await Bun.sleep(50);
    await r.jobs.sync();
  }
  const done = await settled(r.store, t.id);
  expect(r.store.job(id)).toMatchObject({ state: "done", exitCode: 0 });
  expect(done.items.filter((i) => i.kind === "notice")).toMatchObject([{ source: "job", text: expect.stringContaining("begin\nend") }]);
  expect(done.items.find((i) => i.kind === "tool")).toMatchObject({ job: { state: "done" } });
  r.close();
}, 10_000);
