import { afterAll, expect, test } from "bun:test";

process.env.EXEC_TOKEN = "test-exec-token";
const { default: execApp } = await import("../src/index.ts");

const server = Bun.serve({ port: 0, fetch: execApp.fetch });
process.env.EXEC_URL_TEST_OVERRIDE = `http://localhost:${server.port}`;
const { runInExec, spawnInExec } = await import("../../app/src/execRpc/client.ts");

afterAll(() => {
  server.stop(true);
});

test("runs a command and streams its stdout to completion", async () => {
  const chunks: string[] = [];
  let exitCode: number | undefined;
  for await (const c of runInExec("test-session", ["echo", "hello from exec"], { cwd: "/tmp" })) {
    if ("chunk" in c) chunks.push(c.chunk);
    else exitCode = c.exitCode;
  }
  expect(chunks.join("")).toContain("hello from exec");
  expect(exitCode).toBe(0);
});

test("aborting the client signal kills the remote process promptly", async () => {
  const controller = new AbortController();
  const start = Date.now();
  const iterating = (async () => {
    try {
      for await (const _ of runInExec("test-session", ["sleep", "30"], { signal: controller.signal })) {
        // draining
      }
    } catch {
      // fetch abort throws — expected
    }
  })();
  await new Promise((r) => setTimeout(r, 300));
  controller.abort();
  await iterating;
  expect(Date.now() - start).toBeLessThan(5000);
});

test("spawn returns a handle for a detached, outlive-the-turn process", async () => {
  const handle = await spawnInExec("test-session", ["sleep", "5"], { cwd: "/tmp" });
  expect(handle.id).toBeTruthy();
  expect(handle.pid).toBeGreaterThan(0);
});

test("a request without the correct bearer token is rejected", async () => {
  const res = await fetch(`${process.env.EXEC_URL_TEST_OVERRIDE}/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer wrong-token" },
    body: JSON.stringify({ command: ["echo", "should not run"] }),
  });
  expect(res.status).toBe(401);

  const noAuth = await fetch(`${process.env.EXEC_URL_TEST_OVERRIDE}/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ command: ["echo", "should not run"] }),
  });
  expect(noAuth.status).toBe(401);
});
