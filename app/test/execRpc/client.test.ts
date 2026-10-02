import { afterAll, beforeAll, expect, test } from "bun:test";

const saved = { token: process.env.EXEC_TOKEN, url: process.env.EXEC_URL_TEST_OVERRIDE };
process.env.EXEC_TOKEN = "test-exec-token";
const { default: execApp } = await import("../../../exec/src/index.ts");

const server = Bun.serve({ port: 0, fetch: execApp.fetch });
// The query string gives this file its own module instance; another file's mock.module() on client.ts would otherwise replace these exports.
const { runInExec, spawnInExec } = (await import("../../src/execRpc/client.ts" + "?own-instance")) as typeof import("../../src/execRpc/client.ts");

// Test files load before any run, so env set at load time can be overwritten by a later-loaded file.
beforeAll(() => {
  process.env.EXEC_TOKEN = "test-exec-token";
  process.env.EXEC_URL_TEST_OVERRIDE = `http://localhost:${server.port}`;
});

afterAll(() => {
  server.stop(true);
  for (const [key, value] of [["EXEC_TOKEN", saved.token], ["EXEC_URL_TEST_OVERRIDE", saved.url]] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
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
