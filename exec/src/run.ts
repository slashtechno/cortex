import { randomUUID } from "node:crypto";
import { register, unregister, get } from "./processRegistry.ts";

export interface RunOptions {
  command: string[];
  cwd?: string;
  detach?: boolean; // true = the outlive-the-turn primitive; returns immediately
  // Extra env vars merged over this process's own — how app forwards exec-env-vars
  // (see app/src/vault/execEnv.ts) per call, never baked into the container itself.
  env?: Record<string, string>;
}

export interface RunHandle {
  id: string;
  pid: number;
}

// Foreground run: streams stdout/stderr chunks as they arrive, resolves with
// the exit code. Killing the caller's connection (see index.ts) kills this
// process too — that's the concrete mechanism behind "killing the RPC call
// to exec should also kill the underlying process there."
export async function* runForeground(
  opts: RunOptions,
  signal?: AbortSignal
): AsyncGenerator<{ stream: "stdout" | "stderr"; chunk: string } | { exitCode: number }> {
  const proc = Bun.spawn(opts.command, {
    cwd: opts.cwd ?? "/workspace",
    stdout: "pipe",
    stderr: "pipe",
    env: opts.env ? { ...process.env, ...opts.env } : undefined,
  });

  const onAbort = () => proc.kill();
  signal?.addEventListener("abort", onAbort);

  const decoder = new TextDecoder();
  async function* pump(readable: ReadableStream<Uint8Array>, stream: "stdout" | "stderr") {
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

// Detached run: for the outlive-the-turn primitive. Returns immediately with
// a handle; the process keeps running after this function returns.
export function runDetached(opts: RunOptions): RunHandle {
  const id = randomUUID();
  const proc = Bun.spawn(opts.command, {
    cwd: opts.cwd ?? "/workspace",
    stdout: "ignore",
    stderr: "ignore",
    env: opts.env ? { ...process.env, ...opts.env } : undefined,
  });
  register(id, proc);
  proc.exited.then(() => unregister(id));
  return { id, pid: proc.pid };
}

export function kill(id: string): boolean {
  const proc = get(id);
  if (!proc) return false;
  proc.kill();
  return true;
}
