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
// Matches docker-compose.yml's `volumes.ts_workspace.name` — declared explicitly there (rather
// than left to compose's default `<project>_ts_workspace` prefixing) specifically so this constant
// doesn't have to guess or derive the project-prefixed name.
const WORKSPACE_VOLUME = "cortex_ts_workspace";
// Sandbox container names all share this prefix (see containerName below) — used both to connect
// each one to the network and to sweep leaked containers left running after an `app` restart.
const CONTAINER_PREFIX = "cortex-sandbox-";

function containerName(sessionId: string): string {
  // Docker container names are restricted to [a-zA-Z0-9_.-]; session ids are already opaque
  // random strings (see db/client.ts's id generation) but this guards against any future id
  // format change silently producing an invalid `docker run --name`.
  return `${CONTAINER_PREFIX}${sessionId.replace(/[^a-zA-Z0-9_.-]/g, "")}`;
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

let imageReady: Promise<void> | undefined;

// `docker image inspect` on an already-built tag exits 0 and does nothing, so every boot after the
// first is a single cheap inspect. Builds straight from this repo's own checkout via the docker
// socket `app` already holds — Dockerfile.app deliberately COPYs exec/ and Dockerfile.exec
// alongside its own sources (they're otherwise unused by `app`) specifically so this build has a
// context to run against without a separate source checkout. Absolute paths throughout: this
// process's cwd is /repo/app (Dockerfile.app's final WORKDIR), not the repo root the build context
// needs. Unlike ensureSandboxNetwork below, a failed attempt clears `imageReady` instead of caching
// the rejection forever — a `docker network create` failure is essentially never transient, but a
// multi-minute image build pulling packages over the network is exactly where a transient failure
// lives, and the next session creating a sandbox should get a fresh attempt, not a stale error.
export function ensureExecImage(): Promise<void> {
  if (imageReady) return imageReady;
  const attempt = (async () => {
    const inspect = await run(["image", "inspect", IMAGE]);
    if (inspect.code === 0) return;
    console.log(`Building ${IMAGE} from Dockerfile.exec (first boot only) — this can take a minute...`);
    const built = await run(["build", "-f", "/repo/Dockerfile.exec", "-t", IMAGE, "/repo"]);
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
      // --alias app: `docker network connect` without it registers this container's own name
      // (compose assigns something like cortex-ts-app-1, not "app") as the DNS name on the new
      // network — sandboxes point their egress proxy env at http://app:8105 (see execRpc/client.ts),
      // which only resolves if this alias is set explicitly. Already-connected/already-aliased is
      // not an error worth surfacing — ignore its exit code.
      await run(["network", "connect", "--alias", "app", NETWORK, selfContainer]);
    }
  })());
}

// Boot-time sweep: `active`'s sessionId->container map is in-memory and empty on every fresh `app`
// process, so a restart (deploy, crash, etc.) while sandboxes were running would otherwise leak
// them forever — `--rm` only removes a container on a clean `stop`, not on `app` simply forgetting
// about it. Mirrors what run/recovery.ts already does for RUNNING sessions with no live process.
// Best-effort: swallows its own errors rather than throwing, since this runs unconditionally at
// `app` boot (see index.ts) and a missing `docker` binary — the test suite's environment, or a
// deployment not yet wired for per-session sandboxing — must not crash every other route/test that
// imports this module transitively.
export async function reconcileSandboxesOnBoot(): Promise<void> {
  try {
    const result = await run(["ps", "-aq", "--filter", `name=^${CONTAINER_PREFIX}`]);
    if (result.code !== 0 || !result.stdout.trim()) return;
    const ids = result.stdout.trim().split("\n").filter(Boolean);
    await run(["rm", "-f", ...ids]);
  } catch (err) {
    console.warn("reconcileSandboxesOnBoot: skipped (docker unavailable?)", err);
  }
}

const active = new Map<string, string>(); // sessionId -> container name

// Lazily created on first workspace_exec/spawn_process call for a session, not at session
// creation — a session that never runs a shell command never pays for a container at all.
export async function ensureSandbox(sessionId: string): Promise<string> {
  const existing = active.get(sessionId);
  if (existing) return existing;

  await Promise.all([ensureExecImage(), ensureSandboxNetwork()]);
  const name = containerName(sessionId);
  const result = await run([
    "run",
    "-d",
    "--rm",
    "--name",
    name,
    "--network",
    NETWORK,
    "-v",
    // Same volume `app` itself mounts at /repo/data/workspace (docker-compose.yml) — workspace_*
    // tools (app/src/tools/workspace.ts) are deliberately GLOBAL scratch space shared by every
    // session, not per-session isolated, so every sandbox has to see the identical directory
    // workspace_exec's cwd:"/workspace" expects, matching what workspace_read/write see from `app`.
    `${WORKSPACE_VOLUME}:/workspace`,
    "-e",
    `EXEC_TOKEN=${process.env.EXEC_TOKEN ?? ""}`,
    IMAGE,
  ]);
  if (result.code !== 0) {
    throw new Error(`failed to start sandbox for session ${sessionId}: ${result.stderr}`);
  }
  active.set(sessionId, name);
  // `docker run -d` returns as soon as the container starts, not once its process is actually
  // accepting connections — confirmed by hand against a real Docker daemon: the very first
  // runInExec call landed on a bare container whose exec server hadn't bound its port yet and
  // failed with ECONNREFUSED. Poll until it's actually reachable rather than trusting `-d`'s
  // return as "ready."
  await waitUntilReachable(name);
  return name;
}

async function waitUntilReachable(name: string, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await fetch(`http://${name}:${EXEC_PORT}/`, { signal: AbortSignal.timeout(300) });
      return; // any HTTP response (even 401/404) proves the server is up
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error(`sandbox ${name} did not become reachable within ${timeoutMs}ms`);
}

// Container's own name is its DNS hostname on a Docker user-defined network — no port mapping or
// service-discovery layer needed beyond that.
export function sandboxUrl(sessionId: string): string | undefined {
  const name = active.get(sessionId);
  return name ? `http://${name}:${EXEC_PORT}` : undefined;
}

// Called on session FINISHED/ERROR/WAITING_FOR_CONFIRMATION (see run/loop.ts and run/failRun.ts) —
// a sandbox has no reason to keep running once its session has paused or ended. A later resume
// that calls workspace_exec/spawn_process again just recreates one via ensureSandbox — the
// workspace itself lives on the shared volume, not in the container. `--rm` above means the
// container removes itself on stop; this just issues the stop. This was previously defined but
// never actually called anywhere, which leaked one container per session that ever ran a shell
// command — confirmed by hand while verifying Phase 4's cutover checklist.
//
// Deliberately doesn't check isPinnedForTerminal itself — the pin is checked at each of THIS
// function's call sites instead (run/loop.ts, run/failRun.ts), so db/sessions.ts's deleteSession
// can keep calling this unconditionally: deleting a session must always tear its container down,
// open terminal or not.
export async function destroySandbox(sessionId: string): Promise<void> {
  const name = active.get(sessionId);
  if (!name) return;
  active.delete(sessionId);
  await run(["stop", "-t", "5", name]);
}

// Keeps a session's sandbox alive past the normal run-lifecycle teardown above, for as long as a
// human terminal (routes/terminalWs.ts) is attached to it or within its reconnect grace window.
const pinned = new Map<string, { releaseTimer?: ReturnType<typeof setTimeout> }>();
const TERMINAL_RELEASE_GRACE_MS = 90_000;

export function pinForTerminal(sessionId: string): void {
  const existing = pinned.get(sessionId);
  if (existing?.releaseTimer) clearTimeout(existing.releaseTimer);
  pinned.set(sessionId, {});
}

// A WebSocket dropped without an explicit "close terminal" (reload, wifi blip, laptop sleep) —
// held for a grace window rather than released immediately, so a reconnect within it still finds
// the container (and, via exec's own terminal.ts idle timer, the same running shell) in place.
export function scheduleTerminalRelease(sessionId: string, graceMs = TERMINAL_RELEASE_GRACE_MS): void {
  const entry = pinned.get(sessionId);
  if (!entry) return;
  if (entry.releaseTimer) clearTimeout(entry.releaseTimer);
  entry.releaseTimer = setTimeout(() => pinned.delete(sessionId), graceMs);
}

// Explicit "close terminal" — release immediately, no grace window.
export function releaseTerminalPinNow(sessionId: string): void {
  const entry = pinned.get(sessionId);
  if (entry?.releaseTimer) clearTimeout(entry.releaseTimer);
  pinned.delete(sessionId);
}

export function isPinnedForTerminal(sessionId: string): boolean {
  return pinned.has(sessionId);
}

// What run/loop.ts and run/failRun.ts actually call at their run-lifecycle transitions — skips the
// teardown (logging why) while a terminal is pinning the container. db/sessions.ts's deleteSession
// does NOT use this: it calls destroySandbox directly, unconditionally.
export async function destroySandboxUnlessPinned(sessionId: string, reason: string): Promise<void> {
  if (isPinnedForTerminal(sessionId)) {
    console.log(`Session ${sessionId}: sandbox kept alive on ${reason} — an attached terminal is pinning it`);
    return;
  }
  await destroySandbox(sessionId);
}
