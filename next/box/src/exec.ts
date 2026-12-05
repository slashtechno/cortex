// Runs one shell command in its own process group, streams its output, and keeps only the tail in memory.
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type { ExecRequest, ExecResult } from "@cortex/shared";
import { resolveIn, shown } from "./paths.ts";

const KEEP_DEFAULT = 64 * 1024;
const KILL_GRACE_MS = 2000;
// A background child can hold the pipes open after the shell exits; stop reading shortly after.
const DRAIN_MS = 200;

/** The daemon's environment minus its own secrets, so a command cannot read the token. */
export function commandEnv(extra: Record<string, string | undefined>): Record<string, string> {
  const base = Object.fromEntries(Object.entries(process.env).filter(([k, v]) => v !== undefined && !k.startsWith("BOX_")));
  return Object.fromEntries(Object.entries({ ...base, ...extra }).filter(([, v]) => v !== undefined)) as Record<string, string>;
}

export function killGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      process.kill(pid, signal);
    } catch {}
  }
}

/** The last `max` bytes of a stream, plus a spill file once the total passes `max`. */
class Output {
  private tail: Uint8Array[] = [];
  private tailBytes = 0;
  private head: Uint8Array[] = [];
  private writer: ReturnType<ReturnType<typeof Bun.file>["writer"]> | null = null;
  total = 0;

  constructor(
    private max: number,
    private spillPath: string | null,
  ) {}

  async add(chunk: Uint8Array) {
    this.total += chunk.length;
    this.tail.push(chunk);
    this.tailBytes += chunk.length;
    while (this.tailBytes - this.tail[0]!.length >= this.max) this.tailBytes -= this.tail.shift()!.length;
    if (!this.spillPath) return;
    if (this.writer) {
      this.writer.write(chunk);
      await this.writer.flush();
    } else if (this.total > this.max) {
      await mkdir(dirname(this.spillPath), { recursive: true });
      this.writer = Bun.file(this.spillPath).writer();
      for (const c of [...this.head, chunk]) this.writer.write(c);
      this.head = [];
      await this.writer.flush();
    } else this.head.push(chunk);
  }

  async end(): Promise<{ output: string; spilled: boolean }> {
    await this.writer?.end();
    const all = new Uint8Array(this.tailBytes);
    let at = 0;
    for (const c of this.tail) all.set(c, (at += c.length) - c.length);
    const kept = all.subarray(Math.max(0, all.length - this.max));
    // A cut can split a character; drop the broken lead bytes.
    const text = new TextDecoder().decode(kept).replace(/^�+/, "");
    return { output: text, spilled: !!this.writer };
  }
}

export async function runExec(root: string, req: ExecRequest, signal: AbortSignal, onOut: (text: string) => void): Promise<ExecResult> {
  const cwd = resolveIn(root, req.cwd);
  await mkdir(cwd, { recursive: true });
  const spill = req.spillPath ? resolveIn(root, req.cwd, req.spillPath) : null;
  const out = new Output(req.keepBytes ?? KEEP_DEFAULT, spill);

  const proc = Bun.spawn(["bash", "-c", req.command], {
    cwd,
    env: commandEnv({ ...req.env, CORTEX_EXEC_ID: req.id, CORTEX_TASK_ID: req.owner.taskId, CORTEX_PROJECT_ID: req.owner.projectId }),
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    detached: true,
  });

  let timedOut = false;
  const stop = () => {
    killGroup(proc.pid, "SIGTERM");
    setTimeout(() => killGroup(proc.pid, "SIGKILL"), KILL_GRACE_MS).unref();
  };
  const onAbort = () => stop();
  if (signal.aborted) stop();
  signal.addEventListener("abort", onAbort);
  const timer = req.timeoutSec ? setTimeout(() => ((timedOut = true), stop()), req.timeoutSec * 1000) : undefined;

  // One decoder per stream so a character split across chunks survives; writes are serialized through `queue`.
  let queue = Promise.resolve();
  const readers: ReadableStreamDefaultReader<Uint8Array>[] = [];
  const pump = async (stream: ReadableStream<Uint8Array>) => {
    const reader = stream.getReader();
    readers.push(reader);
    const decoder = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true as const }));
      if (done) break;
      onOut(decoder.decode(value, { stream: true }));
      queue = queue.then(() => out.add(value));
    }
  };
  const pumps = Promise.all([pump(proc.stdout), pump(proc.stderr)]);

  const exitCode = await proc.exited;
  clearTimeout(timer);
  signal.removeEventListener("abort", onAbort);
  await Promise.race([pumps, Bun.sleep(DRAIN_MS)]);
  for (const r of readers) r.cancel().catch(() => {});
  await queue;
  const { output, spilled } = await out.end();
  return {
    exitCode: timedOut || signal.aborted ? null : exitCode,
    timedOut,
    output,
    totalBytes: out.total,
    ...(spilled && spill ? { spilled: shown(root, spill) } : {}),
  };
}
