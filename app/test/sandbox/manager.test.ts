import { afterAll, beforeAll, expect, test } from "bun:test";
import { updateConfigOverride } from "../../src/config/load.ts";
import { destroySandbox, ensureSandbox, sandboxUrl, setSandboxDepsForTest } from "../../src/sandbox/manager.ts";

const calls: string[][] = [];
const running = new Set<string>();
let stopDelayMs = 0;
let reachableCalls = 0;
let reachableGate: Promise<void> = Promise.resolve();
let restore: () => void;

beforeAll(() => {
  restore = setSandboxDepsForTest({
    docker: async (args) => {
      calls.push(args);
      // Mirror docker: a second `run --name` while the first exists fails.
      if (args[0] === "image" || args[0] === "network") return { code: 0, stdout: "", stderr: "", timedOut: false };
      if (args[0] === "run") {
        const name = args[args.indexOf("--name") + 1];
        if (running.has(name)) return { code: 125, stdout: "", stderr: "name already in use", timedOut: false };
        running.add(name);
      }
      if (args[0] === "stop") {
        await new Promise((r) => setTimeout(r, stopDelayMs));
        running.delete(args[args.length - 1]);
      }
      if (args[0] === "rm") for (const n of args.slice(2)) running.delete(n);
      return { code: 0, stdout: "", stderr: "", timedOut: false };
    },
    waitUntilReachable: async () => {
      reachableCalls++;
      await reachableGate;
    },
  });
});
afterAll(() => restore());

test("concurrent ensureSandbox calls start one container and none returns before it is reachable", async () => {
  let release!: () => void;
  reachableGate = new Promise<void>((r) => (release = r));
  const settled: string[] = [];
  const a = ensureSandbox("s1").then((n) => settled.push(n));
  const b = ensureSandbox("s1").then((n) => settled.push(n));
  await new Promise((r) => setTimeout(r, 20));
  expect(settled).toEqual([]);
  expect(sandboxUrl("s1")).toBeUndefined();
  release();
  await Promise.all([a, b]);
  expect(settled).toEqual(["cortex-sandbox-s1", "cortex-sandbox-s1"]);
  expect(calls.filter((c) => c[0] === "run")).toHaveLength(1);
  expect(reachableCalls).toBe(1);
  expect(sandboxUrl("s1")).toBe("http://cortex-sandbox-s1:8104");
});

test("destroySandbox stops the container and a later ensureSandbox starts a new one", async () => {
  reachableGate = Promise.resolve();
  await destroySandbox("s1");
  expect(calls.some((c) => c[0] === "stop" && c.includes("cortex-sandbox-s1"))).toBe(true);
  expect(sandboxUrl("s1")).toBeUndefined();
  await ensureSandbox("s1");
  expect(calls.filter((c) => c[0] === "run")).toHaveLength(2);
});

test("a sandbox that never becomes reachable is removed and not registered", async () => {
  const before = calls.length;
  const restoreLocal = setSandboxDepsForTest({
    waitUntilReachable: async () => {
      throw new Error("not reachable");
    },
  });
  try {
    await expect(ensureSandbox("s2")).rejects.toThrow("not reachable");
  } finally {
    restoreLocal();
  }
  expect(sandboxUrl("s2")).toBeUndefined();
  expect(calls.slice(before).some((c) => c[0] === "rm" && c.includes("cortex-sandbox-s2"))).toBe(true);
});

test("starting right after a slow stop does not collide on the container name", async () => {
  stopDelayMs = 50;
  try {
    await ensureSandbox("s3");
    const stopping = destroySandbox("s3"); // not awaited, like the run-loop teardown
    await expect(ensureSandbox("s3")).resolves.toBe("cortex-sandbox-s3");
    await stopping;
  } finally {
    stopDelayMs = 0;
  }
});

test("a sandbox mounts only its own workspace and the shared folder, never the volume root", async () => {
  const restoreEnv = setSandboxDepsForTest({ inContainer: () => true });
  await ensureSandbox("s-mount");
  restoreEnv();
  const run = calls.filter((c) => c[0] === "run").at(-1)!;
  const mounts = run.filter((_, i) => run[i - 1] === "--mount");
  expect(mounts).toEqual([
    "type=volume,src=cortex_ts_workspace,dst=/workspace,volume-subpath=sessions/s-mount",
    "type=volume,src=cortex_ts_workspace,dst=/workspace/shared,volume-subpath=shared",
  ]);
  expect(run).not.toContain("-v");
});

test("with cross-session access off, a sandbox mounts only its own workspace", async () => {
  await updateConfigOverride({ sessions: { cross_session: false } });
  const restoreEnv = setSandboxDepsForTest({ inContainer: () => true });
  try {
    await ensureSandbox("s-no-shared");
  } finally {
    restoreEnv();
    await updateConfigOverride({ sessions: { cross_session: true } });
  }
  const run = calls.filter((c) => c[0] === "run").at(-1)!;
  expect(run.filter((_, i) => run[i - 1] === "--mount")).toEqual([
    "type=volume,src=cortex_ts_workspace,dst=/workspace,volume-subpath=sessions/s-no-shared",
  ]);
});

test("a live sandbox keeps its shared/ mount when the setting changes, and path resolution follows it", async () => {
  const { resolveInWorkspace, SHARED_PATH } = await import("../../src/sessionData/workspacePaths.ts");
  await ensureSandbox("s-live");
  await updateConfigOverride({ sessions: { cross_session: false } });
  try {
    expect(await resolveInWorkspace("s-live", "shared/x.txt")).toBe(`${SHARED_PATH}/x.txt`);
    await destroySandbox("s-live");
    expect(await resolveInWorkspace("s-live", "shared/x.txt")).not.toBe(`${SHARED_PATH}/x.txt`);
  } finally {
    await updateConfigOverride({ sessions: { cross_session: true } });
  }
});

test("a scheduled run's sandbox mounts its job's workspace", async () => {
  const { createApprovedJob } = await import("../../src/scheduler/jobs.ts");
  const { makeSession } = await import("../helpers/fixtures.ts");
  const job = createApprovedJob({ name: "mount-job", cron: "0 8 * * *", goal: "g" });
  const session = makeSession({ jobId: job.id });
  const restoreEnv = setSandboxDepsForTest({ inContainer: () => true });
  await ensureSandbox(session.id);
  restoreEnv();
  const run = calls.filter((c) => c[0] === "run").at(-1)!;
  expect(run).toContain(`type=volume,src=cortex_ts_workspace,dst=/workspace,volume-subpath=sessions/job-${job.id}`);
});

test("an app run on the host binds the same two folders instead of volume subpaths", async () => {
  const { workspaceDir, SHARED_PATH } = await import("../../src/sessionData/workspacePaths.ts");
  const restoreEnv = setSandboxDepsForTest({ inContainer: () => false });
  await ensureSandbox("s-host");
  restoreEnv();
  const run = calls.filter((c) => c[0] === "run").at(-1)!;
  expect(run.filter((_, i) => run[i - 1] === "--mount")).toEqual([
    `type=bind,src=${workspaceDir("s-host")},dst=/workspace`,
    `type=bind,src=${SHARED_PATH},dst=/workspace/shared`,
  ]);
});

test("a failed start names the Docker version requirement when the subpath mount is rejected", async () => {
  const restore = setSandboxDepsForTest({
    docker: async (args) => ({
      code: args[0] === "run" ? 125 : 0,
      stdout: "",
      stderr: args[0] === "run" ? "invalid mount config: volume-subpath is not supported" : "",
      timedOut: false,
    }),
  });
  await expect(ensureSandbox("s-old-docker")).rejects.toThrow(/Docker Engine 26/);
  restore();
});
