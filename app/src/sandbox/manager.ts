// One disposable exec-image container per session. Every sandbox joins only `cortex-sandbox-net`,
// a Docker `--internal` network with no route out; `app` is attached to it too, so the egress
// proxy (egressProxy.ts) is the sandbox's only path to the internet. Uses the docker CLI through
// the socket `app` already mounts.
import { existsSync } from "node:fs";
import { runProcess } from "../lib/proc.ts";
import { isPinnedForTerminal } from "./terminalPin.ts";
import { crossSessionEnabled } from "../config/load.ts";
import {
  ensureWorkspace,
  forgetSharedMount,
  recordSharedMount,
  SHARED_DIR,
  SHARED_PATH,
  workspaceDir,
  workspaceKey,
} from "../sessionData/workspacePaths.ts";

export { pinForTerminal, scheduleTerminalRelease, releaseTerminalPinNow, isPinnedForTerminal } from "./terminalPin.ts";

const NETWORK = "cortex-sandbox-net";
const IMAGE = "cortex-ts-exec:latest";
const EXEC_PORT = 8104;
// Declared by name in docker-compose.yml so it is not project-prefixed.
const WORKSPACE_VOLUME = "cortex_ts_workspace";
const CONTAINER_PREFIX = "cortex-sandbox-";

function containerName(sessionId: string): string {
  return `${CONTAINER_PREFIX}${sessionId.replace(/[^a-zA-Z0-9_.-]/g, "")}`;
}

async function waitUntilReachable(name: string, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await fetch(`http://${name}:${EXEC_PORT}/`, { signal: AbortSignal.timeout(300) });
      return; // any HTTP response proves the server is up
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error(`sandbox ${name} did not become reachable within ${timeoutMs}ms`);
}

const deps = {
  docker: (args: string[]) => runProcess(["docker", ...args]),
  waitUntilReachable,
  inContainer: () => existsSync("/.dockerenv"),
};

// Replaces the docker runner and reachability probe; returns a function that restores them.
export function setSandboxDepsForTest(overrides: Partial<typeof deps>): () => void {
  const saved = { ...deps };
  Object.assign(deps, overrides);
  return () => Object.assign(deps, saved);
}

let imageReady: Promise<void> | undefined;

// Builds from /repo (Dockerfile.app copies exec/ and Dockerfile.exec in for this). A failed build
// clears the cache so the next session retries; a build pulls packages, so failures can be transient.
export function ensureExecImage(): Promise<void> {
  if (imageReady) return imageReady;
  const attempt = (async () => {
    const inspect = await deps.docker(["image", "inspect", IMAGE]);
    if (inspect.code === 0) return;
    console.log(`Building ${IMAGE} from Dockerfile.exec (first boot only) — this can take a minute...`);
    const built = await deps.docker(["build", "-f", "/repo/Dockerfile.exec", "-t", IMAGE, "/repo"]);
    if (built.code !== 0) throw new Error(`failed to build ${IMAGE}: ${built.stderr}`);
    console.log(`Built ${IMAGE}.`);
  })();
  imageReady = attempt.catch((err) => {
    imageReady = undefined;
    throw err;
  });
  return imageReady;
}

let networkReady: Promise<void> | undefined;

function ensureSandboxNetwork(): Promise<void> {
  return (networkReady ??= (async () => {
    const existing = await deps.docker(["network", "inspect", NETWORK]);
    if (existing.code !== 0) {
      const created = await deps.docker(["network", "create", "--internal", NETWORK]);
      if (created.code !== 0) throw new Error(`failed to create ${NETWORK}: ${created.stderr}`);
    }
    const selfContainer = process.env.HOSTNAME; // Docker sets this to the container's short id
    if (selfContainer) {
      // The alias makes `app` resolve as http://app:<proxy port> from sandboxes (execRpc/client.ts).
      // Already-connected is not an error, so the exit code is ignored.
      await deps.docker(["network", "connect", "--alias", "app", NETWORK, selfContainer]);
    }
  })());
}

// `--rm` only removes a container on a clean stop, so containers left by a crashed `app` are
// swept at boot. Best-effort: tests and deployments without docker must still boot.
export async function reconcileSandboxesOnBoot(): Promise<void> {
  try {
    const result = await deps.docker(["ps", "-aq", "--filter", `name=^${CONTAINER_PREFIX}`]);
    if (result.code !== 0 || !result.stdout.trim()) return;
    const ids = result.stdout.trim().split("\n").filter(Boolean);
    await deps.docker(["rm", "-f", ...ids]);
  } catch (err) {
    console.warn("reconcileSandboxesOnBoot: skipped (docker unavailable?)", err);
  }
}

const active = new Map<string, string>(); // sessionId -> container name, reachable only
const starting = new Map<string, Promise<string>>();

// Inside the `app` container the workspace is the named volume, so a sandbox mounts subpaths of it. An app run
// on the host (development, the live tests) has it as a plain folder, which is bound instead.
function workspaceMounts(sessionId: string, withShared: boolean): string[] {
  const inContainer = deps.inContainer();
  const mounts = [
    inContainer
      ? `type=volume,src=${WORKSPACE_VOLUME},dst=/workspace,volume-subpath=sessions/${workspaceKey(sessionId)}`
      : `type=bind,src=${workspaceDir(sessionId)},dst=/workspace`,
  ];
  if (withShared) {
    mounts.push(
      inContainer
        ? `type=volume,src=${WORKSPACE_VOLUME},dst=/workspace/${SHARED_DIR},volume-subpath=${SHARED_DIR}`
        : `type=bind,src=${SHARED_PATH},dst=/workspace/${SHARED_DIR}`
    );
  }
  return mounts.flatMap((m) => ["--mount", m]);
}

async function startSandbox(sessionId: string): Promise<string> {
  await Promise.all([ensureExecImage(), ensureSandboxNetwork()]);
  const name = containerName(sessionId);
  // A just-stopped container (or one orphaned by a crash) can still hold the name; --rm removes it asynchronously.
  await deps.docker(["rm", "-f", name]);
  await ensureWorkspace(sessionId);
  const withShared = await crossSessionEnabled();
  recordSharedMount(sessionId, withShared);
  const result = await deps.docker([
    "run",
    "-d",
    "--rm",
    "--name",
    name,
    "--network",
    NETWORK,
    // Its own workspace plus, when cross-session access is on, the shared folder: what workspace_* tools see.
    ...workspaceMounts(sessionId, withShared),
    "-e",
    `EXEC_TOKEN=${process.env.EXEC_TOKEN ?? ""}`,
    IMAGE,
  ]);
  if (result.code !== 0) {
    forgetSharedMount(sessionId);
    const hint = /subpath/i.test(result.stderr) ? " (per-session workspaces need Docker Engine 26 or newer)" : "";
    throw new Error(`failed to start sandbox for session ${sessionId}: ${result.stderr}${hint}`);
  }
  // `docker run -d` returns before the exec server binds its port.
  try {
    await deps.waitUntilReachable(name);
  } catch (err) {
    await deps.docker(["rm", "-f", name]).catch(() => {});
    forgetSharedMount(sessionId);
    throw err;
  }
  active.set(sessionId, name);
  return name;
}

// Created on first use, not at session creation. Concurrent callers share one start.
export function ensureSandbox(sessionId: string): Promise<string> {
  const existing = active.get(sessionId);
  if (existing) return Promise.resolve(existing);
  let pending = starting.get(sessionId);
  if (!pending) {
    pending = startSandbox(sessionId).finally(() => starting.delete(sessionId));
    starting.set(sessionId, pending);
  }
  return pending;
}

// The container name is its DNS hostname on the sandbox network.
export function sandboxUrl(sessionId: string): string | undefined {
  const name = active.get(sessionId);
  return name ? `http://${name}:${EXEC_PORT}` : undefined;
}

// Stops the container; a later shell call recreates it, since the workspace lives on the volume.
// Ignores terminal pins: session deletion must always tear down.
export async function destroySandbox(sessionId: string): Promise<void> {
  const pending = starting.get(sessionId);
  if (pending) await pending.catch(() => {});
  const name = active.get(sessionId);
  if (!name) return;
  active.delete(sessionId);
  forgetSharedMount(sessionId);
  await deps.docker(["stop", "-t", "5", name]);
}

// The run-lifecycle teardown (run/loop.ts, run/failRun.ts): skipped while a terminal pins it.
export async function destroySandboxUnlessPinned(sessionId: string, reason: string): Promise<void> {
  if (isPinnedForTerminal(sessionId)) {
    console.log(`Session ${sessionId}: sandbox kept alive on ${reason} — an attached terminal is pinning it`);
    return;
  }
  await destroySandbox(sessionId);
}
