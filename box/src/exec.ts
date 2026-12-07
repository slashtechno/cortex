// A foreground command: started as a job, its log tailed to the caller until it exits, or until it is promoted to run on in the background.
import { copyFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type { ExecRequest, ExecResult } from "@cortex/shared";
import { resolveIn, shown } from "./paths.ts";
import { forgetJobs, spawnJob, stopProcess } from "./jobs.ts";
import { changed, snapshot } from "./scan.ts";

const KEEP_DEFAULT = 64 * 1024;
const POLL_MS = 100;

/** The last `max` bytes of a byte stream. */
class Tail {
  private chunks: Uint8Array[] = [];
  private bytes = 0;
  total = 0;
  constructor(private max: number) {}
  add(c: Uint8Array) {
    this.total += c.length;
    this.chunks.push(c);
    this.bytes += c.length;
    while (this.chunks.length > 1 && this.bytes - this.chunks[0]!.length >= this.max) this.bytes -= this.chunks.shift()!.length;
  }
  text(): string {
    const all = new Uint8Array(this.bytes);
    let at = 0;
    for (const c of this.chunks) all.set(c, (at += c.length) - c.length);
    // A cut can split a character; drop the broken lead bytes.
    return new TextDecoder().decode(all.subarray(Math.max(0, all.length - this.max))).replace(/^�+/, "");
  }
}

export async function runExec(root: string, req: ExecRequest, signal: AbortSignal, onOut: (text: string) => void): Promise<ExecResult> {
  const keep = req.keepBytes ?? KEEP_DEFAULT;
  const scanDir = req.scan !== undefined ? resolveIn(root, req.cwd, req.scan) : null;
  const before = scanDir ? await snapshot(scanDir, req.scanMax) : null;
  const { proc, paths } = await spawnJob(root, { id: req.id, command: req.command, cwd: req.cwd, owner: req.owner, env: req.env, timeoutSec: req.timeoutSec });

  let exited = false;
  void proc.exited.then(() => (exited = true));
  let timedOut = false;
  const deadline = req.timeoutSec ? Date.now() + req.timeoutSec * 1000 : Infinity;
  const promoteAt = req.promoteAfterMs ? Date.now() + req.promoteAfterMs : Infinity;
  const onAbort = () => stopProcess(root, req.id);
  if (signal.aborted) onAbort();
  signal.addEventListener("abort", onAbort);

  const tail = new Tail(keep);
  const decoder = new TextDecoder();
  let pos = 0;
  const drain = async () => {
    const file = Bun.file(paths.log);
    if (file.size <= pos) return;
    const bytes = await file.slice(pos, file.size).bytes();
    pos += bytes.length;
    tail.add(bytes);
    onOut(decoder.decode(bytes, { stream: true }));
  };

  let promoted = false;
  try {
    for (;;) {
      await drain();
      // Checked before the exit: the deadline timer's kill can wake this loop before the next tick.
      if (Date.now() >= deadline) timedOut = true;
      if (exited) break;
      if (!signal.aborted && !timedOut && Date.now() >= promoteAt) {
        promoted = true;
        break;
      }
      await Promise.race([proc.exited, Bun.sleep(POLL_MS)]);
    }
    await drain();
  } finally {
    signal.removeEventListener("abort", onAbort);
  }

  const code = promoted
    ? null
    : await Bun.file(paths.exit)
        .text()
        .then(
          (t) => (/^\d+$/.test(t.trim()) ? Number(t.trim()) : null),
          () => null,
        );
  const after = scanDir && before ? await snapshot(scanDir, req.scanMax) : null;
  const filesChanged = before && after ? changed(root, before, after) : undefined;
  let spilled: string | undefined;
  if (!promoted && tail.total > keep && req.spillPath) {
    const to = resolveIn(root, req.cwd, req.spillPath);
    await mkdir(dirname(to), { recursive: true });
    await copyFile(paths.log, to);
    spilled = shown(root, to);
  }
  // A foreground command leaves nothing behind; a promoted one is now a job and keeps its files.
  if (!promoted) await forgetJobs(root, [req.id]);
  return {
    exitCode: timedOut || signal.aborted ? null : code,
    timedOut,
    output: tail.text(),
    totalBytes: tail.total,
    ...(spilled ? { spilled } : {}),
    ...(promoted ? { promoted: true } : {}),
    ...(filesChanged ? { filesChanged } : {}),
  };
}
