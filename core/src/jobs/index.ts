// Background jobs: rows, starting and promoting them, reading their logs, and telling the owning task once when one ends.
import { DAY_MS, type Activity, type BoxJob, type JobState, type JobStatus, type ListenerSummary } from "@cortex/shared";
import type { Job, Store, Task } from "../store/index.ts";
import type { Box } from "../ports/box.ts";
import type { Tasks } from "../tasks/index.ts";

export type Jobs = ReturnType<typeof createJobs>;

// One read of a job log: enough for a screen of output without filling a small window.
const READ_BYTES = 16 * 1024;
// The end of a job's output quoted in its notice.
const NOTICE_TAIL = 2000;
const POLL_MS = 500;
// How long a stop waits for the process to exit before reporting.
const STOP_WAIT_MS = 4000;
// An app that ends this soon after starting counts as crashing, and waits longer before each restart.
const QUICK_EXIT_MS = 30_000;
const FIRST_DELAY_MS = 5_000;
const MAX_DELAY_MS = 5 * 60_000;
const delayFor = (failures: number) => (failures === 0 ? 0 : Math.min(FIRST_DELAY_MS * 2 ** (failures - 1), MAX_DELAY_MS));

/** A hostname label: lowercase letters, digits and inner hyphens. */
export const APP_NAME = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
/** The box daemon's own port is never an app's. */
export const BOX_PORT = 8793;

export class AppRefused extends Error {}

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";
/** Short ids, since a small model has to copy them back. */
export const newJobId = () => `j_${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => ALPHABET[b % 36]).join("")}`;
export const logPathOf = (id: string) => `.cortex/jobs/${id}.log`;

export function seconds(ms: number): string {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}

const statusOf = (j: Job, now: number): JobStatus => ({ id: j.id, state: j.state, exitCode: j.exitCode, ms: (j.finishedAt ?? now) - j.startedAt });

export function describe(j: Job, now: number): string {
  const ran = seconds((j.finishedAt ?? now) - j.startedAt);
  switch (j.state) {
    case "running":
      return `Job ${j.id} is running (${ran} so far).`;
    case "done":
      return `Job ${j.id} finished with exit code 0 after ${ran}.`;
    case "failed":
      return `Job ${j.id} failed with exit code ${j.exitCode} after ${ran}.`;
    case "stopped":
      if (j.stopReason === "expired") return `App ${j.name ?? j.id} (job ${j.id}) was stopped when its time ran out, after ${ran}.`;
      return `Job ${j.id} was stopped ${j.stopReason === "user" ? "by the user" : ""} after ${ran}.`.replace("  ", " ");
    case "lost":
      return `Job ${j.id} ended after about ${ran} without an exit code (the box restarted, or the process was killed).`;
  }
}

export function createJobs(o: {
  store: Store;
  box: Box;
  tasks: Tasks;
  limits: () => { jobsPerTask: number; appDays: number; commandSeconds: number; jobDays: number };
  /** The environment for a restarted app's shell secrets, for those still switched on. */
  shellEnv?: (names: string[], use: { jobId: string; taskId: string | null }) => Record<string, string> | undefined;
  /** After an app is marked or deleted. */
  onApps?: () => void;
  now?: () => number;
  /** Tests only: overrides `commandSeconds`, which cannot go below 5 s. */
  promoteAfterMs?: number;
}) {
  const { store, box, tasks } = o;
  const now = o.now ?? Date.now;
  const backoff = new Map<string, { failures: number; notBefore: number; pending: boolean }>();

  const endState = (j: Job, exitCode: number | null): Exclude<JobState, "running"> => (j.stopReason ? "stopped" : exitCode === 0 ? "done" : exitCode === null ? "lost" : "failed");

  async function tail(id: string): Promise<string> {
    const log = await box.jobLog(id, -NOTICE_TAIL, NOTICE_TAIL).catch(() => null);
    if (!log?.text.trim()) return "";
    return `\n${log.from > 0 ? "Last output:" : "Output:"}\n${log.text.trimEnd()}`;
  }

  /** Records an end the box reported. `tell`: append a notice to the owning task (and wake it unless the user stopped it). */
  async function settle(j: Job, exitCode: number | null, logBytes: number | undefined, tell: boolean): Promise<Job> {
    const state = endState(j, exitCode);
    if (!store.endJob(j.id, { state, exitCode, ...(logBytes !== undefined ? { logBytes } : {}), expiresAt: now() + o.limits().jobDays * DAY_MS })) return store.job(j.id) ?? j;
    const ended = store.job(j.id)!;
    if (!tell) {
      store.markNotified(j.id);
      return ended;
    }
    const output = await tail(j.id);
    store.tx(() => {
      if (!store.markNotified(j.id) || !ended.taskId) return;
      const text = `${describe(ended, now())}\nCommand: ${ended.command}${output}`;
      tasks.notify(ended.taskId, { source: "job", ref: j.id, requestId: `job:${j.id}`, text, job: statusOf(ended, now()) }, "job", wakes(ended));
    });
    return ended;
  }

  // An app's end, or one the user or its expiry caused, is noted without starting a run.
  const wakes = (j: Job) => !j.keep && !j.stopReason;

  /** A kept job whose process is gone: start it again, after a delay that grows while it keeps crashing. */
  async function supervise(j: Job): Promise<void> {
    const b = backoff.get(j.id) ?? { failures: 0, notBefore: 0, pending: false };
    if (!b.pending) {
      b.failures = now() - j.startedAt < QUICK_EXIT_MS ? b.failures + 1 : 0;
      b.notBefore = now() + delayFor(b.failures);
      b.pending = true;
      backoff.set(j.id, b);
    }
    if (now() < b.notBefore) return;
    b.pending = false;
    try {
      const env = j.secrets.length ? o.shellEnv?.(j.secrets, { jobId: j.id, taskId: j.taskId }) : undefined;
      await box.restartJob(j.id, env);
      store.restartedJob(j.id, now());
    } catch (e) {
      console.error(`core: could not restart app ${j.name ?? j.id}: ${e instanceof Error ? e.message : e}`);
    }
  }

  /** The box's view of a running row: kept jobs restart, others settle when they ended. */
  async function track(j: Job, bj: BoxJob | undefined, tell: boolean): Promise<void> {
    if (j.keep && !j.stopReason && bj) {
      if (!bj.running) await supervise(j);
      else {
        if (now() - j.startedAt > QUICK_EXIT_MS) backoff.delete(j.id);
        if (bj.logBytes !== j.logBytes) store.setJob(j.id, { logBytes: bj.logBytes });
      }
      return;
    }
    if (!bj) await settle(j, null, undefined, tell);
    else if (!bj.running) await settle(j, bj.exitCode, bj.logBytes, tell);
    else if (bj.logBytes !== j.logBytes) store.setJob(j.id, { logBytes: bj.logBytes });
  }

  /** The box's view of one job, settled if it ended. `tell` false when the caller tells the model itself. */
  async function refresh(id: string, tell: boolean): Promise<Job | null> {
    const j = store.job(id);
    if (j?.state !== "running") return j;
    await track(
      j,
      (await box.jobs()).find((b) => b.id === id),
      tell,
    );
    return store.job(id);
  }

  const owned = (task: Task, id: string): Job => {
    const j = store.job(id);
    if (!j || j.taskId !== task.id) throw new Error(`This task has no job ${id}. Use job with action "list" to see its jobs.`);
    return j;
  };

  const runningCount = (taskId: string) => store.jobs({ taskId, state: "running" }).length;
  const overLimit = (taskId: string): string | undefined => {
    const n = runningCount(taskId);
    const limit = o.limits().jobsPerTask;
    return n > limit ? `This task has ${n} running jobs, past the limit of ${limit} in Settings. Stop the ones it no longer needs.` : undefined;
  };

  const jobs = {
    /** A foreground command still running after this continues as a job (Settings, Limits). */
    get promoteAfterMs() {
      return o.promoteAfterMs ?? o.limits().commandSeconds * 1000;
    },
    newId: newJobId,

    /** Starts a background job: the row first, then the process. */
    async start(task: Task, req: { id: string; command: string; cwd: string; env?: Record<string, string>; secrets?: string[]; timeoutSec?: number }): Promise<{ job: Job; warning?: string }> {
      const job = store.createJob({ id: req.id, projectId: task.projectId, taskId: task.id, command: req.command, logPath: logPathOf(req.id), ...(req.secrets ? { secrets: req.secrets } : {}) });
      try {
        await box.startJob({
          id: req.id,
          command: req.command,
          cwd: req.cwd,
          owner: { projectId: task.projectId, taskId: task.id },
          ...(req.env ? { env: req.env } : {}),
          ...(req.timeoutSec ? { timeoutSec: req.timeoutSec } : {}),
        });
      } catch (e) {
        store.tx(() => {
          store.endJob(req.id, { state: "failed", exitCode: null, expiresAt: now() + o.limits().jobDays * DAY_MS });
          store.markNotified(req.id);
        });
        throw e;
      }
      return { job, ...(overLimit(task.id) ? { warning: overLimit(task.id) } : {}) };
    },

    /** Records a foreground command the box kept running past the promotion time. */
    promoted(task: Task, id: string, command: string, startedAt: number): { job: Job; warning?: string } {
      const job = store.createJob({ id, projectId: task.projectId, taskId: task.id, command, logPath: logPathOf(id), startedAt });
      return { job, ...(overLimit(task.id) ? { warning: overLimit(task.id) } : {}) };
    },

    status: (j: Job): JobStatus => statusOf(j, now()),
    describe: (j: Job) => describe(j, now()),

    list(task: Task): Job[] {
      return store.jobs({ taskId: task.id });
    },

    /** The model's read: from its own cursor unless `from` is given; advances the cursor. */
    async read(task: Task, id: string, from?: number): Promise<{ job: Job; text: string; from: number; next: number; size: number }> {
      owned(task, id);
      const j = (await refresh(id, false))!;
      const start = from ?? j.modelCursor;
      const log = await box.jobLog(id, start, READ_BYTES);
      store.setJob(id, { modelCursor: log.next });
      return { job: store.job(id)!, ...log };
    },

    /** Waits for the job to end or `ms` to pass. An end seen here is told to the model by the caller, not by a notice. */
    async wait(task: Task, id: string, ms: number, signal: AbortSignal): Promise<Job> {
      owned(task, id);
      const end = now() + ms;
      for (;;) {
        const j = (await refresh(id, false))!;
        if (j.state !== "running" || now() >= end || signal.aborted) return j;
        await Promise.race([Bun.sleep(Math.min(POLL_MS, Math.max(0, end - now()))), new Promise((r) => signal.addEventListener("abort", r, { once: true }))]);
      }
    },

    /** Stops a job. `by` "model": the caller tells the model; "user" or "expired": the task gets a notice without starting a run. */
    async stop(id: string, by: "model" | "user" | "expired", task?: Task): Promise<Job | null> {
      const j = task ? owned(task, id) : store.job(id);
      if (j?.state !== "running") return j;
      store.setJob(id, { stopReason: by });
      backoff.delete(id);
      await box.stopJob(id).catch(() => false);
      for (const end = now() + STOP_WAIT_MS; now() < end; await Bun.sleep(100)) {
        const r = await refresh(id, by !== "model");
        if (r?.state !== "running") return r;
      }
      return store.job(id);
    },

    /** Brings every running row up to date with the box; ends are told to their tasks once. For boot and the tick. */
    async sync(): Promise<void> {
      const running = store.jobs({ state: "running" });
      const unnotified = store.jobs().filter((j) => j.state !== "running" && !j.notified);
      if (!running.length && !unnotified.length) return;
      const seen = new Map((await box.jobs()).map((b) => [b.id, b]));
      for (const j of running) await track(j, seen.get(j.id), true);
      // Ended but never told: core stopped between recording the end and the notice.
      for (const j of unnotified) {
        const output = await tail(j.id);
        store.tx(() => {
          if (!store.markNotified(j.id) || !j.taskId) return;
          tasks.notify(j.taskId, { source: "job", ref: j.id, requestId: `job:${j.id}`, text: `${describe(j, now())}\nCommand: ${j.command}${output}`, job: statusOf(j, now()) }, "job", wakes(j));
        });
      }
    },

    async log(id: string, from: number, max: number) {
      if (!store.job(id)) return null;
      return box.jobLog(id, from, max);
    },

    seen(id: string, cursor: number) {
      store.setJob(id, { uiCursor: cursor });
    },

    /** Why a name and port cannot be an app's, or null when they can. */
    checkApp(app: { name: string; port: number }, id?: string): string | null {
      const name = app.name.trim().toLowerCase();
      if (!APP_NAME.test(name)) return "An app name is 1 to 40 lowercase letters, digits or hyphens, starting and ending with a letter or digit.";
      if (!Number.isInteger(app.port) || app.port < 1 || app.port > 65_535 || app.port === BOX_PORT) return `Port ${app.port} cannot be an app's port.`;
      const other = store.appByName(name);
      if (other && other.id !== id) return `Another app is already named ${name}. Delete it in Activity or choose another name.`;
      const clash = store.apps().find((a) => a.port === app.port && a.state === "running" && a.id !== id);
      if (clash) return `App ${clash.name} already uses port ${app.port}.`;
      return null;
    },

    /** Marks a running job as an app: kept running across exits and box restarts until it expires. */
    keep(id: string, app: { name: string; port: number }): Job {
      const refused = jobs.checkApp(app, id);
      if (refused) throw new AppRefused(refused);
      const name = app.name.trim().toLowerCase();
      const j = store.job(id);
      if (j?.state !== "running") throw new AppRefused("Only a running job can become an app.");
      if (!store.markApp(id, { name, port: app.port, expiresAt: now() + o.limits().appDays * DAY_MS })) throw new AppRefused("Only a running job can become an app.");
      o.onApps?.();
      return store.job(id)!;
    },

    /** Starts a stopped app again, with a fresh expiry. */
    async startApp(id: string): Promise<Job | null> {
      const j = store.job(id);
      if (!j?.keep) return null;
      if (j.state === "running") return j;
      const env = j.secrets.length ? o.shellEnv?.(j.secrets, { jobId: j.id, taskId: j.taskId }) : undefined;
      await box.restartJob(id, env);
      store.reopenApp(id, { startedAt: now(), expiresAt: now() + o.limits().appDays * DAY_MS });
      backoff.delete(id);
      return store.job(id);
    },

    /** Moves a running app's expiry to the app lifetime from now. */
    extendApp(id: string): Job | null {
      const j = store.job(id);
      if (!j?.keep) return null;
      store.setAppExpiry(id, now() + o.limits().appDays * DAY_MS);
      return store.job(id);
    },

    /** Stops the app, then removes its row, its sign-ins and its log. */
    async deleteApp(id: string): Promise<boolean> {
      const j = store.job(id);
      if (!j?.keep) return false;
      if (j.state === "running") await jobs.stop(id, "user");
      store.deleteJob(id);
      o.onApps?.();
      backoff.delete(id);
      await box.forgetJobs([id]).catch(() => []);
      return true;
    },

    /** Stops running apps whose time is up. For the slow tick. */
    async expire(): Promise<number> {
      const due = store.expiredApps();
      for (const j of due) await jobs.stop(j.id, "expired");
      return due.length;
    },

    /** Live runs, jobs, listening ports mapped to their jobs, and recent runs. */
    async activity(recent = 50): Promise<Activity> {
      const titles = new Map(store.tasks().map((t) => [t.id, t.title]));
      const jobs = store.jobs().map((j) => ({
        id: j.id,
        projectId: j.projectId,
        taskId: j.taskId,
        taskTitle: (j.taskId && titles.get(j.taskId)) || "",
        command: j.command,
        state: j.state,
        exitCode: j.exitCode,
        startedAt: j.startedAt,
        finishedAt: j.finishedAt,
        logBytes: j.logBytes,
        uiCursor: j.uiCursor,
        name: j.keep ? j.name : null,
        port: j.port,
      }));
      const ids = new Set(jobs.map((j) => j.id));
      let listeners: ListenerSummary[] = [];
      let listenersError: string | undefined;
      try {
        // Only ports a task started: a box port is reachable only as an app.
        listeners = (await box.listeners())
          .filter((l) => l.owner)
          .map((l) => ({
            port: l.port,
            address: l.address,
            pid: l.pid,
            taskId: l.owner && titles.has(l.owner.taskId) ? l.owner.taskId : null,
            jobId: l.owner?.jobId && ids.has(l.owner.jobId) ? l.owner.jobId : null,
          }));
      } catch (e) {
        listenersError = e instanceof Error ? e.message : String(e);
      }
      return { live: store.liveRuns(), jobs, listeners, recent: store.recentRuns(recent), ...(listenersError ? { listenersError } : {}) };
    },
  };
  return jobs;
}
