// Every command runs here as a job: in its own process group, with its output in a log and its exit code in `<log>.exit`. What it left running then ends too.
// Running jobs are held in memory, since the container stops with the daemon and takes them along. Their files, under `.cortex/jobs/`, tell core afterwards how each ended; one with no exit code was cut off.
import { appendFile, mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import { closeSync, existsSync, openSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ownerId, type BoxJob, type JobLog, type JobStart, type Owner, type Proc } from "@cortex/shared";
import { writeAtomic } from "./fs.ts";
import { ownerIn } from "./owner.ts";
import { resolveIn } from "./paths.ts";
import { BoxError } from "./errors.ts";

const JOBS_DIR = ".cortex/jobs";
const KILL_GRACE_MS = 2000;
// What a command left running gets this long to end by itself, as `>(tee log)` does, then this long after TERM.
const LEFT_WAIT_MS = 250;
const LEFT_GRACE_MS = 1000;
const ID = /^[\w-]{1,100}$/;

type Meta = { id: string; owner: Owner; command: string; cwd: string; pid: number; startedAt: number };

/** Jobs whose command runs, or whose leftovers are not stopped yet. `kill`: set once told to stop, for what ignores it. */
type Running = { pid: number; kill?: ReturnType<typeof setTimeout> };
const running = new Map<string, Running>();

export type Paths = { meta: string; log: string; exit: string };

function jobPaths(root: string, id: string): Paths {
  if (!ID.test(id)) throw new BoxError("invalid", `Bad job id ${id}`);
  const base = join(root, JOBS_DIR, id);
  return { meta: `${base}.json`, log: `${base}.log`, exit: `${base}.log.exit` };
}

/** Signals a process, or with a negative pid its group; false when there is none. */
function signalTo(pid: number, signal: NodeJS.Signals): boolean {
  try {
    return process.kill(pid, signal);
  } catch {
    return false;
  }
}

/** Whether a process group still has a member. macOS answers EPERM, not success, while the last ones are exiting. */
function groupLives(pid: number): boolean {
  try {
    return process.kill(-pid, 0);
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Processes carrying a job's tag, including ones that left its group with setsid. */
const tagged = (root: string, id: string) => taggedProcs(root).filter((p) => p.owner.jobId === id);

/** Signals everything a job started, each process once. */
function signalJob(root: string, id: string, pid: number, signal: NodeJS.Signals) {
  signalTo(-pid, signal);
  for (const p of tagged(root, id)) if (p.pgid !== pid) signalTo(p.pid, signal);
}

/** TERM to all of a job, then KILL after a grace period. Returns false when the job was not running. */
export function stopProcess(root: string, id: string): boolean {
  const job = running.get(id);
  if (!job) return false;
  signalJob(root, id, job.pid, "SIGTERM");
  clearTimeout(job.kill);
  job.kill = setTimeout(() => signalJob(root, id, job.pid, "SIGKILL"), KILL_GRACE_MS);
  job.kill.unref();
  return true;
}

/** Kills every job as the daemon ends. Outside the container they would run on with nothing to stop them. */
export function killJobs(root: string) {
  for (const [id, { pid }] of running) signalJob(root, id, pid, "SIGKILL");
}

/** Stops what an ended command left running (`server &`, setsid). False when nothing was left, or when the job was told to stop, which kills it all in time. */
async function stopLeftovers(root: string, id: string, job: Running): Promise<boolean> {
  const { pid } = job;
  // Both, since a process shows no tag while it is starting and one that used setsid is not in the group.
  const left = () => groupLives(pid) || tagged(root, id).length > 0;
  const gone = async (ms: number) => {
    for (const end = Date.now() + ms; left(); await Bun.sleep(25)) if (Date.now() >= end) return false;
    return true;
  };
  if (job.kill) {
    await gone(KILL_GRACE_MS + LEFT_GRACE_MS);
    return false;
  }
  if (await gone(LEFT_WAIT_MS)) return false;
  for (const signal of ["SIGTERM", "SIGKILL"] as const) {
    signalJob(root, id, pid, signal);
    if (await gone(LEFT_GRACE_MS)) break;
  }
  return true;
}

function readMeta(root: string, id: string): Meta | null {
  try {
    return JSON.parse(readFileSync(jobPaths(root, id).meta, "utf8")) as Meta;
  } catch {
    return null;
  }
}

/** Starts the command in a process group of its own. The meta file is written before this returns. `again`: a restart under the same id. `settled`: it ended, with its exit recorded and nothing of it left running. `timedOut`: its timeout ended it. */
export async function spawnJob(root: string, req: JobStart, again = false): Promise<{ proc: Bun.Subprocess; paths: Paths; meta: Meta; settled: Promise<void>; timedOut: () => boolean }> {
  const cwd = resolveIn(root, req.cwd);
  await mkdir(cwd, { recursive: true });
  await mkdir(join(root, JOBS_DIR), { recursive: true });
  const paths = jobPaths(root, req.id);
  if (!again && existsSync(paths.meta)) throw new BoxError("exists", `Job ${req.id} already exists`);
  const owner = { ...req.owner, jobId: req.id };
  const log = openSync(paths.log, "a");
  const proc = Bun.spawn(["bash", "-c", req.command], {
    cwd,
    env: { ...process.env, ...req.env, CORTEX_ROOT: root, CORTEX_JOB_ID: req.id, CORTEX_TASK_ID: owner.taskId },
    stdio: ["ignore", log, log],
    detached: true,
  });
  closeSync(log);
  let late = false;
  const timeout = req.timeoutSec ? setTimeout(() => ((late = true), stopProcess(root, req.id)), req.timeoutSec * 1000) : undefined;
  timeout?.unref();
  const job: Running = { pid: proc.pid };
  running.set(req.id, job);
  // `code` is 128 + the signal's number when one ended it.
  const settled = proc.exited.then(async (code) => {
    clearTimeout(timeout);
    await writeAtomic(paths.exit, new Response(String(code))).catch(() => {});
    if (await stopLeftovers(root, req.id, job)) await appendFile(paths.log, "\n[Stopped what this command left running]\n").catch(() => {});
    clearTimeout(job.kill);
    running.delete(req.id);
  });
  const meta: Meta = { id: req.id, owner, command: req.command, cwd: req.cwd, pid: proc.pid, startedAt: Date.now() };
  await Bun.write(paths.meta, JSON.stringify(meta));
  return { proc, paths, meta, settled, timedOut: () => late };
}

/** Starts an ended app's command again under the same id, appending to its log. */
export async function restartJob(root: string, id: string, env?: Record<string, string>): Promise<Meta> {
  const m = readMeta(root, id);
  if (!m) throw new BoxError("not_found", `No job ${id}`);
  if (running.has(id)) throw new BoxError("exists", `Job ${id} is still running`);
  const p = jobPaths(root, id);
  await rm(p.exit, { force: true });
  await appendFile(p.log, `\n[restarted ${new Date().toISOString()}]\n`);
  return (await spawnJob(root, { id, command: m.command, cwd: m.cwd, owner: {}, ...(env ? { env } : {}) }, true)).meta;
}

/** The code a job wrote when it exited; null while it runs or when it wrote none. */
export async function exitCode(p: Paths): Promise<number | null> {
  const text = await readFile(p.exit, "utf8").catch(() => null);
  return text === null || !/^\d+$/.test(text.trim()) ? null : Number(text.trim());
}

export async function listJobs(root: string): Promise<BoxJob[]> {
  const names = await readdir(join(root, JOBS_DIR)).catch(() => [] as string[]);
  const out: BoxJob[] = [];
  for (const n of names) {
    if (!n.endsWith(".json")) continue;
    const m = readMeta(root, n.slice(0, -5));
    if (!m) continue;
    const p = jobPaths(root, m.id);
    // Read before the exit code, or a job that ends in between looks cut off.
    const live = running.has(m.id);
    const code = await exitCode(p);
    const size = await stat(p.log).then(
      (s) => s.size,
      () => 0,
    );
    out.push({ id: m.id, owner: m.owner, command: m.command, pid: m.pid, startedAt: m.startedAt, running: live, exitCode: code, logBytes: size });
  }
  return out.sort((a, b) => a.startedAt - b.startedAt);
}

// Backs off over UTF-8 continuation bytes so a read never ends inside a character.
function charEnd(bytes: Uint8Array): number {
  const end = bytes.length;
  for (let i = 1; i <= Math.min(3, end); i++) {
    const b = bytes[end - i]!;
    if ((b & 0xc0) === 0x80) continue;
    const need = b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : b >= 0xc0 ? 2 : 1;
    return need > i ? end - i : end;
  }
  return end;
}

/** Up to `max` bytes from `from`; a negative `from` counts back from the end. */
export async function readLog(root: string, id: string, from: number, max: number): Promise<JobLog> {
  const p = jobPaths(root, id);
  const file = Bun.file(p.log);
  if (!(await file.exists())) throw new BoxError("not_found", `No log for job ${id}`);
  const size = file.size;
  let start = from < 0 ? Math.max(0, size + from) : Math.min(from, size);
  let bytes = await file.slice(start, Math.min(size, start + max)).bytes();
  if (from < 0) {
    // A tail can start inside a character; skip to the next one.
    let skip = 0;
    while (skip < bytes.length && skip < 3 && (bytes[skip]! & 0xc0) === 0x80) skip++;
    bytes = bytes.subarray(skip);
    start += skip;
  }
  const end = start + bytes.length < size ? charEnd(bytes) : bytes.length;
  return { text: new TextDecoder().decode(bytes.subarray(0, end)), from: start, next: start + end, size };
}

/** Deletes the files of jobs that are no longer running. */
export async function forgetJobs(root: string, ids: string[]): Promise<string[]> {
  const gone: string[] = [];
  for (const id of ids) {
    if (running.has(id)) continue;
    const p = jobPaths(root, id);
    await Promise.all([p.meta, p.log, p.exit].map((f) => rm(f, { force: true })));
    gone.push(id);
  }
  return gone;
}

// On Linux, any process whose environment carries this box's owner tag, including ones that left their job's group.
function taggedProcs(root: string): Proc[] {
  if (process.platform !== "linux") return [];
  const out: Proc[] = [];
  for (const d of readdirSync("/proc").filter((d) => /^\d+$/.test(d))) {
    try {
      const owner = ownerIn(readFileSync(`/proc/${d}/environ`, "utf8"), root);
      if (!owner || Number(d) === process.pid) continue;
      // Field 5 of stat is the process group, after the command name in parentheses, which may hold any character.
      const stat = readFileSync(`/proc/${d}/stat`, "utf8");
      const pgid = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[2]);
      out.push({ pid: Number(d), pgid, owner });
    } catch {}
  }
  return out;
}

export async function procs(root: string): Promise<Proc[]> {
  const seen = new Map<number, Proc>();
  for (const j of await listJobs(root)) if (j.running) seen.set(j.pid, { pid: j.pid, pgid: j.pid, owner: j.owner });
  for (const p of taggedProcs(root)) if (!seen.has(p.pid)) seen.set(p.pid, p);
  return [...seen.values()];
}

/** Stops every process that goes with one of these tasks or apps; returns the pids signalled. */
export async function killOwners(root: string, ids: string[]): Promise<number[]> {
  const doomed = new Set(ids);
  const hit: number[] = [];
  for (const j of await listJobs(root)) if (j.running && doomed.has(ownerId(j.owner)) && stopProcess(root, j.id)) hit.push(j.pid);
  // A job's group was signalled whole above, so only strays outside those groups remain.
  const groups = new Set(hit);
  for (const p of taggedProcs(root)) {
    if (!doomed.has(ownerId(p.owner)) || hit.includes(p.pid) || groups.has(p.pgid)) continue;
    signalTo(-p.pgid, "SIGTERM");
    signalTo(p.pid, "SIGTERM");
    hit.push(p.pid);
    setTimeout(() => {
      try {
        const now = ownerIn(readFileSync(`/proc/${p.pid}/environ`, "utf8"), root);
        if (now && ownerId(now) === ownerId(p.owner)) process.kill(p.pid, "SIGKILL");
      } catch {}
    }, KILL_GRACE_MS).unref();
  }
  return hit;
}
