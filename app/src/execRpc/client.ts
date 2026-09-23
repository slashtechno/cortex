// Per-session RPC client: each session gets its own sandbox container (see sandbox/manager.ts),
// created lazily on first use. EXEC_URL_TEST_OVERRIDE, when set, bypasses per-session orchestration
// entirely and talks to one fixed exec endpoint instead — this is what exec-rpc.test.ts uses to test
// the raw RPC surface against an in-process fake server with no real Docker daemon involved. No real
// deployment sets this: Dockerfile.app deliberately does not bake it, so a real boot always goes
// through ensureSandbox.
import { ensureSandbox, sandboxUrl } from "../sandbox/manager.ts";

const EGRESS_PROXY_PORT = 8105;

// exec accepts arbitrary shell commands from whoever can reach it — this
// authenticates app as the only legitimate caller. Read lazily (not at
// module top level) so tests that never call into exec don't need it set.
function authHeader(): Record<string, string> {
  const token = process.env.EXEC_TOKEN;
  if (!token) throw new Error("EXEC_TOKEN not set — required to call exec");
  return { Authorization: `Bearer ${token}` };
}

async function urlFor(sessionId: string): Promise<string> {
  // Deliberately NOT named EXEC_URL: that name shipped in the prior single-shared-exec
  // architecture and Dockerfile.app no longer sets it, specifically so a real deployment can never
  // silently skip ensureSandbox and hand every session the same unsandboxed container. This override
  // exists only for exec-rpc.test.ts's in-process fake server, which has no real Docker daemon to
  // talk to.
  const testOverride = process.env.EXEC_URL_TEST_OVERRIDE;
  if (testOverride) return testOverride;
  await ensureSandbox(sessionId);
  const url = sandboxUrl(sessionId);
  if (!url) throw new Error(`sandbox for session ${sessionId} failed to start`);
  return url;
}

// Every command a sandbox runs gets its network egress routed through the proxy `app` runs (see
// sandbox/egressProxy.ts) — `app` is reachable by container name on the sandbox's ONLY network,
// so this is the sandbox's one possible path to the internet, not an opt-in the command can skip.
// Exported for routes/terminalWs.ts: a human's shell in the same sandbox needs the identical
// routing, or curl/pip/npm in it silently fail with no explanation.
export function withEgressProxyEnv(env: Record<string, string> | undefined): Record<string, string> {
  const proxyUrl = `http://app:${EGRESS_PROXY_PORT}`;
  return { ...env, http_proxy: proxyUrl, https_proxy: proxyUrl, HTTP_PROXY: proxyUrl, HTTPS_PROXY: proxyUrl };
}

export interface ExecChunk {
  stream: "stdout" | "stderr";
  chunk: string;
}
export interface ExecExit {
  exitCode: number;
}

// App-side client for exec's narrow RPC. `signal` is threaded from the run's
// own AbortController (see app/src/run/abort.ts) — aborting it cancels this
// fetch, which exec's kill-on-disconnect handler turns into an actual
// process kill on its side.
export async function* runInExec(
  sessionId: string,
  command: string[],
  opts: { cwd?: string; signal?: AbortSignal; env?: Record<string, string> } = {}
): AsyncGenerator<ExecChunk | ExecExit> {
  const res = await fetch(`${await urlFor(sessionId)}/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeader() },
    body: JSON.stringify({ command, cwd: opts.cwd, env: withEgressProxyEnv(opts.env) }),
    signal: opts.signal,
  });
  if (!res.ok || !res.body) {
    throw new Error(`exec RPC failed: ${res.status} ${await res.text().catch(() => "")}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const frames = buf.split("\n\n");
    buf = frames.pop() ?? "";
    for (const frame of frames) {
      const dataLine = frame.split("\n").find((l) => l.startsWith("data:"));
      if (!dataLine) continue;
      yield JSON.parse(dataLine.slice(5).trim());
    }
  }
}

export async function spawnInExec(
  sessionId: string,
  command: string[],
  opts: { cwd?: string; env?: Record<string, string> } = {}
): Promise<{ id: string; pid: number }> {
  const res = await fetch(`${await urlFor(sessionId)}/spawn`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeader() },
    body: JSON.stringify({ command, cwd: opts.cwd, env: withEgressProxyEnv(opts.env) }),
  });
  if (!res.ok) throw new Error(`exec spawn failed: ${res.status}`);
  return res.json();
}

export async function killInExec(sessionId: string, id: string): Promise<boolean> {
  const res = await fetch(`${await urlFor(sessionId)}/kill/${encodeURIComponent(id)}`, {
    method: "POST",
    headers: authHeader(),
  });
  if (!res.ok) throw new Error(`exec kill failed: ${res.status}`);
  const body = (await res.json()) as { killed: boolean };
  return body.killed;
}
