// Read lazily (not at module top level), same reasoning as authHeader()
// below: whichever test file's import graph reaches this module FIRST would
// otherwise pin its process.env.EXEC_URL for every later file that imports
// it too (see app/test/setup.ts's header comment) — exec-rpc.test.ts sets
// its own EXEC_URL before calling in, so a module-load-time read can miss it
// entirely when another file imports this module first.
function execUrl(): string {
  return process.env.EXEC_URL ?? "http://exec:8104";
}

// exec accepts arbitrary shell commands from whoever can reach it — this
// authenticates app as the only legitimate caller. Read lazily (not at
// module top level) so tests that never call into exec don't need it set.
function authHeader(): Record<string, string> {
  const token = process.env.EXEC_TOKEN;
  if (!token) throw new Error("EXEC_TOKEN not set — required to call exec");
  return { Authorization: `Bearer ${token}` };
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
  command: string[],
  opts: { cwd?: string; signal?: AbortSignal; env?: Record<string, string> } = {}
): AsyncGenerator<ExecChunk | ExecExit> {
  const res = await fetch(`${execUrl()}/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeader() },
    body: JSON.stringify({ command, cwd: opts.cwd, env: opts.env }),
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
  command: string[],
  opts: { cwd?: string; env?: Record<string, string> } = {}
): Promise<{ id: string; pid: number }> {
  const res = await fetch(`${execUrl()}/spawn`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeader() },
    body: JSON.stringify({ command, cwd: opts.cwd, env: opts.env }),
  });
  if (!res.ok) throw new Error(`exec spawn failed: ${res.status}`);
  return res.json();
}

export async function killInExec(id: string): Promise<boolean> {
  const res = await fetch(`${execUrl()}/kill/${encodeURIComponent(id)}`, {
    method: "POST",
    headers: authHeader(),
  });
  if (!res.ok) throw new Error(`exec kill failed: ${res.status}`);
  const body = (await res.json()) as { killed: boolean };
  return body.killed;
}
