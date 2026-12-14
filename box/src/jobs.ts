// Every command runs here as a job: a detached wrapper that appends output to a log and writes `<log>.exit` when the command ends.
// The files live under `.cortex/jobs/` at the root, so a job survives a daemon restart and a move of its folder.
import { appendFile, readdir, readFile, rename, rm, stat, mkdir } from "node:fs/promises";
import os from "node:os";
import { sandboxed } from "./sandbox.ts";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { BoxJob, BoxJobLog, JobStart, Owner, Proc } from "@cortex/shared";
import { resolveIn } from "./paths.ts";
import { BoxError } from "./errors.ts";

const JOBS_DIR = ".cortex/jobs";
const KILL_GRACE_MS = 2000;
const ID = /^[\w-]{1,100}$/;

// TERM reaches the whole group; the trap lets the wrapper outlive it long enough to record the exit code.
const WRAPPER = 'trap : TERM INT HUP\nbash -c "$1" </dev/null >>"$2" 2>&1\nc=$?\nprintf %s "$c" >"$2.exit.part" && mv -f "$2.exit.part" "$2.exit"';

type Meta = { id: string; owner: Owner; command: string; cwd: string; pid: number; startedAt: number; deadline?: number };

export type Paths = { meta: string; log: string; exit: string };

function jobPaths(root: string, id: string): Paths {
  if (!ID.test(id)) throw new BoxError("invalid", `Bad job id ${id}`);
  const base = join(root, JOBS_DIR, id);
  return { meta: `${base}.json`, log: `${base}.log`, exit: `${base}.log.exit` };
}

/** The daemon's environment minus its own secrets, so a command cannot read the token. */
function commandEnv(extra: Record<string, string | undefined>): Record<string, string> {
  const base = Object.fromEntries(Object.entries(process.env).filter(([k, v]) => v !== undefined && !k.startsWith("BOX_")));
  return Object.fromEntries(Object.entries({ ...base, ...extra }).filter(([, v]) => v !== undefined)) as Record<string, string>;
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      process.kill(pid, signal);
    } catch {}
  }
}

// A pid is ours only while its command line still carries the job's tag, so a reused pid is never signalled.
const tag = (id: string) => `cortex-job-${id}`;
function commandLines(): (pid: number) => string {
  if (process.platform === "linux")
    return (pid) => {
      try {
        return readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " ");
      } catch {
        return "";
      }
    };
  const out = Bun.spawnSync(["ps", "-axo", "pid=,command="]).stdout.toString();
  const map = new Map(
    out
      .split("\n")
      .map((l) => l.trim().match(/^(\d+)\s+(.*)$/))
      .filter((m) => !!m)
      .map((m) => [Number(m![1]), m![2]!] as const),
  );
  return (pid) => map.get(pid) ?? "";
}

// Jobs this daemon spawned whose exit it has not yet recorded; they count as running until it has.
const unsettled = new Set<string>();
const alive = (lines: (pid: number) => string, m: Meta) => unsettled.has(m.id) || lines(m.pid).includes(tag(m.id));

const timers = new Map<string, ReturnType<typeof setTimeout>>();

/** TERM to the group, then KILL after a grace period. Returns false when the job was not running. */
export function stopProcess(root: string, id: string): boolean {
  const m = readMeta(root, id);
  if (!m || !alive(commandLines(), m)) return false;
  signalGroup(m.pid, "SIGTERM");
  setTimeout(() => {
    if (alive(commandLines(), m)) signalGroup(m.pid, "SIGKILL");
  }, KILL_GRACE_MS).unref();
  return true;
}

function armTimeout(root: string, m: Meta) {
  if (!m.deadline || timers.has(m.id)) return;
  const t = setTimeout(() => (timers.delete(m.id), stopProcess(root, m.id)), Math.max(0, m.deadline - Date.now()));
  t.unref();
  timers.set(m.id, t);
}

function readMeta(root: string, id: string): Meta | null {
  try {
    return JSON.parse(readFileSync(jobPaths(root, id).meta, "utf8")) as Meta;
  } catch {
    return null;
  }
}

/** Starts the command detached in its own process group. The meta file is written before this returns. `again`: a restart that keeps the log. */
export async function spawnJob(root: string, req: JobStart, again = false): Promise<{ proc: Bun.Subprocess; paths: Paths; meta: Meta }> {
  const cwd = resolveIn(root, req.cwd);
  await mkdir(cwd, { recursive: true });
  await mkdir(join(root, JOBS_DIR), { recursive: true });
  const paths = jobPaths(root, req.id);
  if (!again && existsSync(paths.meta)) throw new BoxError("exists", `Job ${req.id} already exists`);
  if (!again) await Bun.write(paths.log, "");
  const owner = { ...req.owner, jobId: req.id };
  const proc = Bun.spawn([...sandboxed(root), "bash", "-c", WRAPPER, tag(req.id), req.command, paths.log], {
    cwd,
    env: commandEnv({ ...req.env, CORTEX_JOB_ID: req.id, CORTEX_TASK_ID: owner.taskId, CORTEX_PROJECT_ID: owner.projectId }),
    stdio: ["ignore", "ignore", "ignore"],
    detached: true,
  });
  const meta: Meta = { id: req.id, owner, command: req.command, cwd: req.cwd, pid: proc.pid, startedAt: Date.now(), ...(req.timeoutSec ? { deadline: Date.now() + req.timeoutSec * 1000 } : {}) };
  await Bun.write(paths.meta, JSON.stringify(meta));
  armTimeout(root, meta);
  unsettled.add(req.id);
  void proc.exited.then(async (code) => {
    clearTimeout(timers.get(req.id));
    timers.delete(req.id);
    // A signal that lands before the wrapper's trap is set kills it unrecorded, so record it here.
    if (!existsSync(paths.exit)) {
      const n = proc.signalCode ? 128 + (os.constants.signals[proc.signalCode] ?? 0) : code;
      await Bun.write(`${paths.exit}.part`, String(n))
        .then(() => rename(`${paths.exit}.part`, paths.exit))
        .catch(() => {});
    }
    unsettled.delete(req.id);
  });
  return { proc, paths, meta };
}

/** Starts an ended job's command again under the same id, appending to its log; `cwd` and `projectId` follow a move of its task. */
export async function restartJob(root: string, id: string, o: { env?: Record<string, string>; cwd?: string; projectId?: string } = {}): Promise<Meta> {
  const m = readMeta(root, id);
  if (!m) throw new BoxError("not_found", `No job ${id}`);
  if (alive(commandLines(), m)) throw new BoxError("exists", `Job ${id} is still running`);
  const p = jobPaths(root, id);
  await rm(p.exit, { force: true });
  await appendFile(p.log, `\n[restarted ${new Date().toISOString()}]\n`);
  const { owner, command } = m;
  return (await spawnJob(root, { id, command, cwd: o.cwd ?? m.cwd, owner: { projectId: o.projectId ?? owner.projectId, taskId: owner.taskId }, ...(o.env ? { env: o.env } : {}) }, true)).meta;
}

/** The code a job wrote when it exited; null while it runs or when it wrote none. */
export async function exitCode(p: Paths): Promise<number | null> {
  const text = await readFile(p.exit, "utf8").catch(() => null);
  return text === null || !/^\d+$/.test(text.trim()) ? null : Number(text.trim());
}

export async function listJobs(root: string): Promise<BoxJob[]> {
  const names = await readdir(join(root, JOBS_DIR)).catch(() => [] as string[]);
  const lines = commandLines();
  const out: BoxJob[] = [];
  for (const n of names) {
    if (!n.endsWith(".json")) continue;
    const m = readMeta(root, n.slice(0, -5));
    if (!m) continue;
    const p = jobPaths(root, m.id);
    const code = await exitCode(p);
    const size = await stat(p.log).then(
      (s) => s.size,
      () => 0,
    );
    out.push({ id: m.id, owner: m.owner, command: m.command, pid: m.pid, startedAt: m.startedAt, running: code === null && alive(lines, m), exitCode: code, logBytes: size });
  }
  return out.sort((a, b) => a.startedAt - b.startedAt);
}

/** Re-arms timeouts for jobs a previous daemon started. */
export async function adoptJobs(root: string) {
  for (const j of await listJobs(root))
    if (j.running) {
      const m = readMeta(root, j.id);
      if (m) armTimeout(root, m);
    }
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
export async function readLog(root: string, id: string, from: number, max: number): Promise<BoxJobLog> {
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
  const lines = commandLines();
  const gone: string[] = [];
  for (const id of ids) {
    const m = readMeta(root, id);
    if (m && alive(lines, m)) continue;
    const p = jobPaths(root, id);
    await Promise.all([p.meta, p.log, p.exit, `${p.log}.exit.part`].map((f) => rm(f, { force: true })));
    gone.push(id);
  }
  return gone;
}

// On Linux, any process whose environment carries an owner tag, including ones that left their job's group.
function taggedProcs(): Proc[] {
  if (process.platform !== "linux") return [];
  const out: Proc[] = [];
  for (const d of readdirSync("/proc").filter((d) => /^\d+$/.test(d))) {
    try {
      const env = new Map(
        readFileSync(`/proc/${d}/environ`, "utf8")
          .split("\0")
          .map((kv) => [kv.slice(0, kv.indexOf("=")), kv.slice(kv.indexOf("=") + 1)] as const),
      );
      const taskId = env.get("CORTEX_TASK_ID");
      const projectId = env.get("CORTEX_PROJECT_ID");
      if (!taskId || !projectId || Number(d) === process.pid) continue;
      // Field 5 of stat is the process group, after the command name in parentheses.
      const pgid = Number(readFileSync(`/proc/${d}/stat`, "utf8").split(") ")[1]!.split(" ")[2]);
      const jobId = env.get("CORTEX_JOB_ID");
      out.push({ pid: Number(d), pgid, owner: { taskId, projectId, ...(jobId ? { jobId } : {}) } });
    } catch {}
  }
  return out;
}

export async function procs(root: string): Promise<Proc[]> {
  const seen = new Map<number, Proc>();
  for (const j of await listJobs(root)) if (j.running) seen.set(j.pid, { pid: j.pid, pgid: j.pid, owner: j.owner });
  for (const p of taggedProcs()) if (!seen.has(p.pid)) seen.set(p.pid, p);
  return [...seen.values()];
}

/** Stops every process owned by one of `taskIds`; returns the pids signalled. */
export async function killOwners(root: string, taskIds: string[]): Promise<number[]> {
  const doomed = new Set(taskIds);
  const hit: number[] = [];
  for (const j of await listJobs(root)) if (j.running && doomed.has(j.owner.taskId) && stopProcess(root, j.id)) hit.push(j.pid);
  // A job's group was signalled whole above, so only strays outside those groups remain.
  const groups = new Set(hit);
  for (const p of taggedProcs()) {
    if (!doomed.has(p.owner.taskId) || hit.includes(p.pid) || groups.has(p.pgid)) continue;
    signalGroup(p.pgid, "SIGTERM");
    try {
      process.kill(p.pid, "SIGTERM");
    } catch {}
    hit.push(p.pid);
    setTimeout(() => {
      try {
        if (readFileSync(`/proc/${p.pid}/environ`, "utf8").includes(`CORTEX_TASK_ID=${p.owner.taskId}\0`)) process.kill(p.pid, "SIGKILL");
      } catch {}
    }, KILL_GRACE_MS).unref();
  }
  return hit;
}
