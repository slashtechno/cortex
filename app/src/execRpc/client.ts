// RPC client for the exec server inside each session's sandbox (sandbox/manager.ts).
import { ensureSandbox, sandboxUrl } from "../sandbox/manager.ts";
import { EGRESS_PROXY_PORT } from "../sandbox/egressPolicy.ts";
import { proxyUrlFor } from "../sandbox/egressIdentity.ts";

// exec runs arbitrary shell commands for whoever reaches it; the token marks `app` as the only
// legitimate caller. Read lazily so tests that never call exec don't need it set.
export function authHeader(): Record<string, string> {
  const token = process.env.EXEC_TOKEN;
  if (!token) throw new Error("EXEC_TOKEN not set — required to call exec");
  return { Authorization: `Bearer ${token}` };
}

async function urlFor(sessionId: string): Promise<string> {
  // Test-only: points at an in-process fake exec server. No deployment sets it, so a real boot
  // always goes through ensureSandbox.
  const testOverride = process.env.EXEC_URL_TEST_OVERRIDE;
  if (testOverride) return testOverride;
  await ensureSandbox(sessionId);
  const url = sandboxUrl(sessionId);
  if (!url) throw new Error(`sandbox for session ${sessionId} failed to start`);
  return url;
}

// Routes a command's network traffic through the egress proxy. Also used by routes/terminalWs.ts
// so a human's shell gets the same routing.
export function withEgressProxyEnv(sessionId: string, env: Record<string, string> | undefined): Record<string, string> {
  const proxyUrl = proxyUrlFor(sessionId, EGRESS_PROXY_PORT);
  return { ...env, http_proxy: proxyUrl, https_proxy: proxyUrl, HTTP_PROXY: proxyUrl, HTTPS_PROXY: proxyUrl };
}

export interface ExecChunk {
  stream: "stdout" | "stderr";
  chunk: string;
}
export interface ExecExit {
  exitCode: number;
}

// Aborting `signal` cancels the fetch; exec kills the process when the client disconnects.
export async function* runInExec(
  sessionId: string,
  command: string[],
  opts: { cwd?: string; signal?: AbortSignal; env?: Record<string, string> } = {}
): AsyncGenerator<ExecChunk | ExecExit> {
  const res = await fetch(`${await urlFor(sessionId)}/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeader() },
    body: JSON.stringify({ command, cwd: opts.cwd, env: withEgressProxyEnv(sessionId, opts.env) }),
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
    body: JSON.stringify({ command, cwd: opts.cwd, env: withEgressProxyEnv(sessionId, opts.env) }),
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
