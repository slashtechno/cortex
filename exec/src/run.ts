import { randomUUID } from "node:crypto";

interface RunOptions {
  command: string[];
  cwd?: string;
  // Extra env vars merged over this process's own; app forwards exec env vars per call.
  env?: Record<string, string>;
}

interface RunHandle {
  id: string;
  pid: number;
}

// Processes started by /spawn, so /kill/:id can find them.
const detached = new Map<string, Bun.Subprocess>();

// Each child leads its own process group, so killing the group also stops grandchildren
// (`bash -c "npm run dev"`).
function spawn(opts: RunOptions, stdio: "pipe" | "ignore"): Bun.Subprocess<"ignore", any, any> {
  return Bun.spawn(opts.command, {
    cwd: opts.cwd ?? "/workspace",
    stdout: stdio,
    stderr: stdio,
    detached: true,
    env: opts.env ? { ...process.env, ...opts.env } : undefined,
  });
}

export function killGroup(proc: Bun.Subprocess, signal: NodeJS.Signals = "SIGTERM"): void {
  try {
    process.kill(-proc.pid, signal);
  } catch {
    proc.kill(signal);
  }
}

// Streams stdout/stderr chunks as they arrive, then the exit code. Aborting `signal` (the caller's
// connection closing, see index.ts) kills the process.
export async function* runForeground(
  opts: RunOptions,
  signal?: AbortSignal
): AsyncGenerator<{ stream: "stdout" | "stderr"; chunk: string } | { exitCode: number }> {
  const proc = spawn(opts, "pipe");

  const onAbort = () => killGroup(proc);
  if (signal?.aborted) onAbort();
  signal?.addEventListener("abort", onAbort);

  // One decoder per stream: a multibyte character split across chunks must not be corrupted by the other stream's bytes.
  async function* pump(readable: ReadableStream<Uint8Array>, stream: "stdout" | "stderr") {
    const decoder = new TextDecoder();
    const reader = readable.getReader();
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      yield { stream, chunk: decoder.decode(value, { stream: true }) } as const;
    }
  }

  // Interleave stdout/stderr as they arrive rather than waiting for one to finish.
  const stdoutIter = pump(proc.stdout as ReadableStream<Uint8Array>, "stdout");
  const stderrIter = pump(proc.stderr as ReadableStream<Uint8Array>, "stderr");
  const pending = new Map<AsyncGenerator, Promise<{ it: AsyncGenerator; res: IteratorResult<any> }>>();
  const next = (it: AsyncGenerator) => it.next().then((res) => ({ it, res }));
  pending.set(stdoutIter, next(stdoutIter));
  pending.set(stderrIter, next(stderrIter));

  try {
    while (pending.size > 0) {
      const { it, res } = await Promise.race(pending.values());
      if (res.done) {
        pending.delete(it);
      } else {
        yield res.value;
        pending.set(it, next(it));
      }
    }
    const exitCode = await proc.exited;
    yield { exitCode };
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}

// Returns immediately; the process keeps running after the request ends.
export function runDetached(opts: RunOptions): RunHandle {
  const id = randomUUID();
  const proc = spawn(opts, "ignore");
  detached.set(id, proc);
  proc.exited.then(() => detached.delete(id));
  return { id, pid: proc.pid };
}

export function kill(id: string): boolean {
  const proc = detached.get(id);
  if (!proc) return false;
  killGroup(proc);
  return true;
}
