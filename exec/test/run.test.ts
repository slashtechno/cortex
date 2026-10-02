import { afterAll, expect, test } from "bun:test";

process.env.EXEC_TOKEN = "test-exec-token";
const { runForeground } = await import("../src/run.ts");
const { default: execApp } = await import("../src/index.ts");

const server = Bun.serve({ port: 0, fetch: execApp.fetch });
afterAll(() => {
  server.stop(true);
});

async function collect(command: string[], signal?: AbortSignal) {
  const out = { stdout: "", stderr: "", exitCode: undefined as number | undefined };
  for await (const c of runForeground({ command, cwd: "/tmp" }, signal)) {
    if ("exitCode" in c) out.exitCode = c.exitCode;
    else out[c.stream] += c.chunk;
  }
  return out;
}

test("a multibyte character split across chunks survives interleaved stderr output", async () => {
  // Euro sign is e2 82 ac: each stream gets its first two bytes, then (after a pause) its last.
  const script = `printf '\\xe2\\x82'; printf '\\xe2\\x82' >&2; sleep 0.3; printf '\\xac'; printf '\\xac' >&2`;
  const out = await collect(["bash", "-c", script]);
  expect(out.stdout).toBe("€");
  expect(out.stderr).toBe("€");
});

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test("aborting kills the whole process group, grandchildren included", async () => {
  const controller = new AbortController();
  let grandchild = 0;
  for await (const c of runForeground({ command: ["bash", "-c", "sleep 30 & echo $!; wait"], cwd: "/tmp" }, controller.signal)) {
    if ("chunk" in c && !grandchild) {
      grandchild = Number(c.chunk.trim());
      expect(alive(grandchild)).toBe(true);
      controller.abort();
    }
  }
  await new Promise((r) => setTimeout(r, 200));
  expect(grandchild).toBeGreaterThan(0);
  expect(alive(grandchild)).toBe(false);
});

test("a signal that is already aborted still stops the process", async () => {
  const start = Date.now();
  const out = await collect(["sleep", "30"], AbortSignal.abort());
  expect(out.exitCode).not.toBe(0);
  expect(Date.now() - start).toBeLessThan(5000);
});

test("/run and /spawn answer 400 to malformed bodies instead of failing", async () => {
  const post = (path: string, body: string) =>
    fetch(`http://localhost:${server.port}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer test-exec-token" },
      body,
    });
  for (const path of ["/run", "/spawn"]) {
    expect((await post(path, "{not json")).status).toBe(400);
    expect((await post(path, JSON.stringify({ command: [] }))).status).toBe(400);
    expect((await post(path, JSON.stringify({ command: ["echo", 5] }))).status).toBe(400);
    expect((await post(path, JSON.stringify({}))).status).toBe(400);
  }
});
