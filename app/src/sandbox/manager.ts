// Per-session sandbox lifecycle: one disposable `exec`-image container per session, replacing the
// old single shared `exec` container. Real session-creation volume on the live instance is low
// (~1-5/day, confirmed against the live DB during rewrite planning), so a container-per-session
// model is cheap — the exec image's layers are shared across containers, so each session only
// costs a thin writable diff.
//
// Isolation mechanism: every sandbox container joins ONLY the `cortex-sandbox-net` Docker network,
// created with `--internal` — Docker's own primitive for "no route to the outside world at all,"
// not a hand-rolled iptables rule. `app` is the one container dual-homed onto both the normal
// bridge network (real internet access) and `cortex-sandbox-net` (reachable from every sandbox),
// so the egress proxy (see egressProxy.ts) it runs is the sandbox's only possible path out.
//
// This intentionally shells out to the `docker` CLI rather than pulling in a Docker Engine API
// client library — `app`'s container needs the host's Docker socket bind-mounted either way, and
// the CLI is already present in the base image family used here.
import { spawn, type ChildProcess } from "node:child_process";
import type { EventEmitter } from "node:events";

const NETWORK = "cortex-sandbox-net";
const IMAGE = "cortex-ts-exec:latest";
const EXEC_PORT = 8104;

function containerName(sessionId: string): string {
  // Docker container names are restricted to [a-zA-Z0-9_.-]; session ids are already opaque
  // random strings (see db/client.ts's id generation) but this guards against any future id
  // format change silently producing an invalid `docker run --name`.
  return `cortex-sandbox-${sessionId.replace(/[^a-zA-Z0-9_.-]/g, "")}`;
}

async function run(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    // Cast through EventEmitter: the @types/node resolved in this environment appears to be a
    // mismatched/incomplete copy (see the tsc investigation in this session) that doesn't surface
    // ChildProcess's inherited EventEmitter methods — this is a real, always-present Node API at
    // runtime regardless of what the local type resolution claims.
    const child = spawn("docker", args) as ChildProcess & EventEmitter;
    let stdout = "";
    let stderr = "";
    (child.stdout as EventEmitter | null)?.on("data", (c) => (stdout += c));
    (child.stderr as EventEmitter | null)?.on("data", (c) => (stderr += c));
    child.on("error", reject);
    child.on("close", (code: number | null) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

let networkReady: Promise<void> | undefined;

// Idempotent: `docker network create` on an existing name fails harmlessly, checked for by name
// first so repeated boots don't spam stderr. Also ensures `app`'s own container is attached to
// this network — sandboxes can only reach the proxy `app` runs if `app` is ON the network too.
function ensureSandboxNetwork(): Promise<void> {
  return (networkReady ??= (async () => {
    const existing = await run(["network", "inspect", NETWORK]);
    if (existing.code !== 0) {
      const created = await run(["network", "create", "--internal", NETWORK]);
      if (created.code !== 0) throw new Error(`failed to create ${NETWORK}: ${created.stderr}`);
    }
    const selfContainer = process.env.HOSTNAME; // Docker sets this to the container's own short id
    if (selfContainer) {
      // Already-connected is not an error worth surfacing — ignore its exit code.
      await run(["network", "connect", NETWORK, selfContainer]);
    }
  })());
}

const active = new Map<string, string>(); // sessionId -> container name

// Lazily created on first workspace_exec/spawn_process call for a session, not at session
// creation — a session that never runs a shell command never pays for a container at all.
export async function ensureSandbox(sessionId: string): Promise<string> {
  const existing = active.get(sessionId);
  if (existing) return existing;

  await ensureSandboxNetwork();
  const name = containerName(sessionId);
  const result = await run([
    "run",
    "-d",
    "--rm",
    "--name",
    name,
    "--network",
    NETWORK,
    "-e",
    `EXEC_TOKEN=${process.env.EXEC_TOKEN ?? ""}`,
    IMAGE,
  ]);
  if (result.code !== 0) {
    throw new Error(`failed to start sandbox for session ${sessionId}: ${result.stderr}`);
  }
  active.set(sessionId, name);
  return name;
}

// Container's own name is its DNS hostname on a Docker user-defined network — no port mapping or
// service-discovery layer needed beyond that.
export function sandboxUrl(sessionId: string): string | undefined {
  const name = active.get(sessionId);
  return name ? `http://${name}:${EXEC_PORT}` : undefined;
}

// Called on session FINISHED/ERROR/PAUSED (see run/failRun.ts and setStatus's call sites) — a
// sandbox has no reason to keep running once its session isn't. `--rm` above means the container
// removes itself on stop; this just issues the stop.
export async function destroySandbox(sessionId: string): Promise<void> {
  const name = active.get(sessionId);
  if (!name) return;
  active.delete(sessionId);
  await run(["stop", "-t", "5", name]);
}
