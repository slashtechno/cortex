import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExecResult } from "@cortex/shared";
import { createBoxApp } from "../src/app.ts";
import { address, shown } from "../src/listeners.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "cortex-box-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const app = createBoxApp({ root, token: () => "secret-token", version: "test" });
const auth = { authorization: "Bearer secret-token", "content-type": "application/json" };
const owner = { projectId: "p_home", taskId: "t_1" };
// What bash keeps of a command's output; the box itself has no default.
const KEEP_BYTES = 64 * 1024;

const fs = (body: object) => app.request("/fs", { method: "POST", headers: auth, body: JSON.stringify(body) });

async function exec(input: object, signal?: AbortSignal, base?: string): Promise<{ out: string; result?: ExecResult; error?: unknown }> {
  const body = { keepBytes: KEEP_BYTES, ...input };
  const res = base
    ? await fetch(`${base}/exec`, { method: "POST", headers: auth, body: JSON.stringify(body), signal })
    : await app.request("/exec", { method: "POST", headers: auth, body: JSON.stringify(body) });
  const text = await res.text();
  let out = "";
  let result: ExecResult | undefined;
  let error: unknown;
  for (const block of text.split("\n\n")) {
    const event = block.match(/^event: (.*)$/m)?.[1];
    const data = block.match(/^data: (.*)$/m)?.[1];
    if (!data) continue;
    if (event === "out") out += JSON.parse(data).text;
    if (event === "result") result = JSON.parse(data);
    if (event === "error") error = JSON.parse(data);
  }
  return { out, result, error };
}

test("health answers without a token; everything else needs it", async () => {
  expect((await app.request("/health")).status).toBe(200);
  expect((await app.request("/listeners")).status).toBe(401);
  expect((await app.request("/listeners", { headers: { authorization: "Bearer wrong-token!" } })).status).toBe(401);
  const early = createBoxApp({ root, token: () => null, version: "test" });
  expect((await early.request("/health")).status).toBe(200);
  expect((await early.request("/listeners", { headers: auth })).status).toBe(503);
});

test("lines pages a file of any size from the disk: a late offset in 5 MB, one huge line, a binary file and a folder", async () => {
  const cwd = "projects/home/t_lines";
  mkdirSync(join(root, cwd), { recursive: true });
  const lines = async (body: object) => (await fs({ op: "lines", cwd, offset: 1, limit: 2000, maxBytes: 50_000, wrapBytes: 2000, ...body })).json();
  const count = 200_000;
  writeFileSync(join(root, cwd, "big.log"), Array.from({ length: count }, (_, i) => `entry ${String(i + 1).padStart(7, "0")} zażółć 日本 🐢\n`).join(""));
  const late = await lines({ path: "big.log", offset: 199_999 });
  expect(late).toMatchObject({ path: `${cwd}/big.log`, binary: false, total: count, wrapped: false, lines: ["entry 0199999 zażółć 日本 🐢", "entry 0200000 zażółć 日本 🐢"] });
  expect(late.size).toBeGreaterThan(5 * 1024 * 1024);
  const middle = await lines({ path: "big.log", offset: 100_000 });
  expect(middle.lines[0]).toBe("entry 0100000 zażółć 日本 🐢");
  expect(middle.lines.join("\n").length).toBeLessThanOrEqual(50_000);

  const one = "日本語🐢".repeat(150_000);
  writeFileSync(join(root, cwd, "one.txt"), one);
  const first = await lines({ path: "one.txt" });
  expect(first).toMatchObject({ wrapped: true, binary: false });
  expect(first.total).toBeGreaterThan(900);
  let got = "";
  for (let offset = 1; offset <= first.total; ) {
    const page = await lines({ path: "one.txt", offset });
    got += page.lines.join("");
    offset += page.lines.length;
  }
  expect(got).toBe(one);

  writeFileSync(join(root, cwd, "blob.bin"), new Uint8Array([1, 0, 2]));
  expect(await lines({ path: "blob.bin" })).toMatchObject({ binary: true, lines: [], size: 3 });
  expect((await fs({ op: "lines", cwd, path: ".", offset: 1, limit: 1, maxBytes: 100, wrapBytes: 100 })).status).toBe(409);
  expect((await fs({ op: "lines", cwd, path: "none", offset: 1, limit: 1, maxBytes: 100, wrapBytes: 100 })).status).toBe(404);
});

test("files: write, read, list, stat, move and remove inside a task folder", async () => {
  const cwd = "projects/home/t_1";
  expect(await (await fs({ op: "write", cwd, path: "notes/a.txt", content: "hello" })).json()).toEqual({ path: `${cwd}/notes/a.txt`, size: 5, created: true });
  expect(await (await fs({ op: "write", cwd, path: "notes/a.txt", content: "hello again" })).json()).toMatchObject({ created: false });
  expect(await (await fs({ op: "read", cwd, path: "notes/a.txt" })).json()).toMatchObject({ text: "hello again", size: 11, truncated: false, binary: false });
  expect(await (await fs({ op: "read", cwd, path: "notes/a.txt", maxBytes: 5 })).json()).toMatchObject({ text: "hello", truncated: true });
  expect((await (await fs({ op: "list", cwd, path: "." })).json()).entries).toMatchObject([{ name: "notes", type: "dir" }]);
  expect(await (await fs({ op: "stat", cwd, path: "notes/a.txt" })).json()).toMatchObject({ type: "file", size: 11 });
  expect((await fs({ op: "move", cwd, from: "notes/a.txt", to: "b/c.txt" })).status).toBe(200);
  expect((await fs({ op: "read", cwd, path: "notes/a.txt" })).status).toBe(404);
  await fs({ op: "write", cwd, path: "x.txt", content: "" });
  const clash = await fs({ op: "move", cwd, from: "b/c.txt", to: "x.txt" });
  expect(clash.status).toBe(409);
  expect(await clash.json()).toMatchObject({ error: { code: "exists" } });
  expect((await fs({ op: "read", cwd, path: "notes" })).status).toBe(409);
});

test("files: copy a file and a folder, refusing a clash and a copy into itself", async () => {
  const cwd = "projects/home/t_copy";
  await fs({ op: "write", cwd, path: "a/one.txt", content: "one" });
  expect(await (await fs({ op: "copy", cwd, from: "a/one.txt", to: "a/two.txt" })).json()).toEqual({ from: `${cwd}/a/one.txt`, to: `${cwd}/a/two.txt` });
  expect((await fs({ op: "copy", cwd, from: "a", to: "b" })).status).toBe(200);
  expect(await (await fs({ op: "read", cwd, path: "b/two.txt" })).json()).toMatchObject({ text: "one" });
  expect((await fs({ op: "copy", cwd, from: "a/one.txt", to: "b/two.txt" })).status).toBe(409);
  expect((await fs({ op: "copy", cwd, from: "a", to: "a/inside" })).status).toBe(400);
  expect((await fs({ op: "copy", cwd, from: "missing", to: "c" })).status).toBe(404);
  expect(await (await fs({ op: "copy", cwd, from: "a", to: "../../../skills/a" })).json()).toMatchObject({ error: { code: "permission_denied" } });
});

test("upload: a body is written as it arrives, a clash is refused unless it replaces", async () => {
  const put = (path: string, body: string, extra = "") => app.request(`/raw?path=${encodeURIComponent(path)}${extra}`, { method: "PUT", headers: auth, body });
  const path = "projects/home/t_up/in/data.bin";
  expect(await (await put(path, "x".repeat(200_000))).json()).toEqual({ path, size: 200_000, created: true });
  expect(await (await put("projects/home/t_up/.gitkeep", "")).json()).toMatchObject({ size: 0, created: true });
  expect(existsSync(join(root, "projects/home/t_up/.gitkeep"))).toBe(true);
  expect((await put(path, "again")).status).toBe(409);
  expect(await (await put(path, "again", "&overwrite=1")).json()).toEqual({ path, size: 5, created: false });
  expect(await (await app.request(`/raw?path=${encodeURIComponent(path)}`, { headers: auth })).text()).toBe("again");
  expect(readdirSync(join(root, "projects/home/t_up/in"))).toEqual(["data.bin"]);
  expect((await put("projects/home/t_up/in", "x")).status).toBe(409);
  expect(await (await put("skills/x.md", "x")).json()).toMatchObject({ error: { code: "permission_denied" } });
  expect((await put("../out.txt", "x")).status).toBe(400);
});

test("paths outside the root are refused, including through a symlink", async () => {
  for (const path of ["../../../../etc/passwd", "/etc/passwd"]) {
    const r = await fs({ op: "read", cwd: "projects/home/t_1", path });
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({ error: { code: "outside_root" } });
  }
  symlinkSync("/etc", join(root, "escape"));
  expect((await fs({ op: "read", cwd: ".", path: "escape/passwd" })).status).toBe(400);
  expect((await fs({ op: "write", cwd: "escape", path: "x", content: "no" })).status).toBe(400);
  expect((await exec({ id: "x0", command: "pwd", cwd: "../..", owner })).error).toMatchObject({ error: { code: "outside_root" } });
});

test("file operations refuse skills/, which only core writes, through a symlink too", async () => {
  mkdirSync(join(root, "skills"), { recursive: true });
  mkdirSync(join(root, "projects/home/t_1"), { recursive: true });
  symlinkSync("../../../skills", join(root, "projects/home/t_1/lnk"));
  for (const req of [
    { op: "write", cwd: "projects/home/t_1", path: "lnk/x/SKILL.md", content: "no" },
    { op: "write", cwd: "projects/home/t_1", path: "../../../skills/x/SKILL.md", content: "no" },
    { op: "write", cwd: ".", path: "skills/x/SKILL.md", content: "no" },
    { op: "mkdir", cwd: ".", path: "skills/y" },
  ] as const) {
    const r = await fs(req);
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ error: { code: "permission_denied" } });
  }
  expect((await fs({ op: "read", cwd: ".", path: "skills/none" })).status).toBe(404);
});

test("exec streams output, reports the exit code, tags the owner and hides the daemon's secrets", async () => {
  process.env.BOX_TOKEN = "must-not-leak";
  const r = await exec({
    id: "x1",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a shell expansion, run by the box
    command: 'echo out; echo err >&2; echo "[$CORTEX_TASK_ID $CORTEX_PROJECT_ID $CORTEX_JOB_ID ${BOX_TOKEN:-none} $FOO]"; exit 3',
    cwd: "projects/home/t_2",
    owner,
    env: { FOO: "bar" },
  });
  delete process.env.BOX_TOKEN;
  expect(r.result).toMatchObject({ exitCode: 3, timedOut: false });
  expect(r.result!.output).toContain("err");
  expect(r.result!.output).toContain("[t_1 p_home x1 none bar]");
  expect(r.out).toContain("out");
  expect(existsSync(join(root, "projects/home/t_2"))).toBe(true);
});

test("long output keeps the tail and spills the whole text to a file", async () => {
  const r = await exec({ id: "x2", command: "seq 1 20000", cwd: "t3", owner, keepBytes: 1000, spillPath: ".out/x2.log" });
  expect(r.result!.output.length).toBeLessThanOrEqual(1000);
  expect(r.result!.output.trim().endsWith("20000")).toBe(true);
  expect(r.result!.spilled).toBe("t3/.out/x2.log");
  expect((await Bun.file(join(root, "t3/.out/x2.log")).text()).split("\n")[0]).toBe("1");
  const short = await exec({ id: "x3", command: "echo hi", cwd: "t3", owner, keepBytes: 1000, spillPath: ".out/x3.log" });
  expect(short.result!.spilled).toBeUndefined();
  expect(existsSync(join(root, "t3/.out/x3.log"))).toBe(false);
});

test("a timeout kills the whole process group, grandchildren included", async () => {
  const t0 = Date.now();
  const r = await exec({ id: "x4", command: "(sleep 5; touch late) & sleep 5", cwd: "t4", owner, timeoutSec: 0.3 });
  expect(r.result).toMatchObject({ exitCode: null, timedOut: true });
  expect(Date.now() - t0).toBeLessThan(3000);
  await Bun.sleep(5500);
  expect(existsSync(join(root, "t4/late"))).toBe(false);
}, 10_000);

test("the caller hanging up kills the command", async () => {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 0, fetch: app.fetch });
  try {
    const ctl = new AbortController();
    const pending = exec({ id: "x5", command: "sleep 2; touch survived", cwd: "t5", owner }, ctl.signal, `http://127.0.0.1:${server.port}`).catch(() => null);
    await Bun.sleep(300);
    ctl.abort();
    await pending;
    await Bun.sleep(2500);
    expect(existsSync(join(root, "t5/survived"))).toBe(false);
  } finally {
    server.stop(true);
  }
}, 10_000);

test("listener addresses decode from /proc's little-endian hex", () => {
  expect(address("0100007F")).toBe("127.0.0.1");
  expect(address("00000000")).toBe("0.0.0.0");
  expect(address("00000000000000000000000000000000")).toBe("[::]");
  expect(address("00000000000000000000000001000000")).toBe("[::1]");
});

test("the ports list leaves out the daemon itself and loopback ports no task started", () => {
  const owner = { projectId: "p", taskId: "t", jobId: "j" };
  const self = 42;
  expect(shown({ port: 8793, address: "0.0.0.0", pid: self, owner: null }, self)).toBe(false);
  expect(shown({ port: 44823, address: "127.0.0.11", pid: null, owner: null }, self)).toBe(false);
  expect(shown({ port: 5432, address: "[::1]", pid: 7, owner: null }, self)).toBe(false);
  expect(shown({ port: 3000, address: "127.0.0.1", pid: 7, owner }, self)).toBe(true);
  expect(shown({ port: 3000, address: "0.0.0.0", pid: 7, owner }, self)).toBe(true);
  expect(shown({ port: 8080, address: "[::]", pid: 9, owner: null }, self)).toBe(true);
});
