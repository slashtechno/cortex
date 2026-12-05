// Background jobs: rows, starting and promoting them, reading their logs, and telling the owning task once when one ends.
import type { Activity, JobState, JobStatus, ListenerSummary } from "@cortex/shared";
import type { Job, Store, Task } from "../store/index.ts";
import type { Box } from "../ports/box.ts";
import type { Tasks } from "../tasks/index.ts";

export type Jobs = ReturnType<typeof createJobs>;

const DAY = 86_400_000;
const KEEP_MS = 7 * DAY;
const READ_BYTES = 16 * 1024;
const NOTICE_TAIL = 2000;
const POLL_MS = 500;
const STOP_WAIT_MS = 4000;
export const PROMOTE_AFTER_MS = 120_000;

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
      return `Job ${j.id} was stopped ${j.stopReason === "user" ? "by the user" : ""} after ${ran}.`.replace("  ", " ");
    case "lost":
      return `Job ${j.id} ended after about ${ran} without an exit code (the box restarted, or the process was killed).`;
  }
}

export function createJobs(o: { store: Store; box: Box; tasks: Tasks; limits: () => { jobsPerTask: number }; now?: () => number; promoteAfterMs?: number }) {
  const { store, box, tasks } = o;
  const now = o.now ?? Date.now;

  const endState = (j: Job, exitCode: number | null): Exclude<JobState, "running"> =>
    j.stopReason ? "stopped" : exitCode === 0 ? "done" : exitCode === null ? "lost" : "failed";

  async function tail(id: string): Promise<string> {
    const log = await box.jobLog(id, -NOTICE_TAIL, NOTICE_TAIL).catch(() => null);
    if (!log?.text.trim()) return "";
    return `\n${log.from > 0 ? "Last output:" : "Output:"}\n${log.text.trimEnd()}`;
  }

  /** Records an end the box reported. `tell`: append a notice to the owning task (and wake it unless the user stopped it). */
  async function settle(j: Job, exitCode: number | null, logBytes: number | undefined, tell: boolean): Promise<Job> {
    const state = endState(j, exitCode);
    if (!store.endJob(j.id, { state, exitCode, ...(logBytes !== undefined ? { logBytes } : {}), expiresAt: now() + KEEP_MS })) return store.job(j.id) ?? j;
    const ended = store.job(j.id)!;
    if (!tell) {
      store.markNotified(j.id);
      return ended;
    }
    const output = await tail(j.id);
    store.tx(() => {
      if (!store.markNotified(j.id) || !ended.taskId) return;
      const text = `${describe(ended, now())}\nCommand: ${ended.command}${output}`;
      tasks.notify(ended.taskId, { source: "job", ref: j.id, requestId: `job:${j.id}`, text, job: statusOf(ended, now()) }, "job", ended.stopReason !== "user");
    });
    return ended;
  }

  /** The box's view of one job, settled if it ended. `tell` false when the caller tells the model itself. */
  async function refresh(id: string, tell: boolean): Promise<Job | null> {
    const j = store.job(id);
    if (!j || j.state !== "running") return j;
    const bj = (await box.jobs()).find((b) => b.id === id);
    if (!bj) return settle(j, null, undefined, tell);
    if (!bj.running) return settle(j, bj.exitCode, bj.logBytes, tell);
    if (bj.logBytes !== j.logBytes) store.setJob(id, { logBytes: bj.logBytes });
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

  return {
    promoteAfterMs: o.promoteAfterMs ?? PROMOTE_AFTER_MS,
    newId: newJobId,

    /** Starts a background job: the row first, then the process. */
    async start(task: Task, req: { id: string; command: string; cwd: string; env?: Record<string, string>; timeoutSec?: number }): Promise<{ job: Job; warning?: string }> {
      const job = store.createJob({ id: req.id, projectId: task.projectId, taskId: task.id, command: req.command, logPath: logPathOf(req.id) });
      try {
        await box.startJob({ id: req.id, command: req.command, cwd: req.cwd, owner: { projectId: task.projectId, taskId: task.id }, ...(req.env ? { env: req.env } : {}), ...(req.timeoutSec ? { timeoutSec: req.timeoutSec } : {}) });
      } catch (e) {
        store.tx(() => {
          store.endJob(req.id, { state: "failed", exitCode: null, expiresAt: now() + KEEP_MS });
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

    /** Stops a job. `by` "model": the caller tells the model; "user": the task gets a notice without starting a run. */
    async stop(id: string, by: "model" | "user", task?: Task): Promise<Job | null> {
      const j = task ? owned(task, id) : store.job(id);
      if (!j || j.state !== "running") return j;
      store.setJob(id, { stopReason: by });
      await box.stopJob(id).catch(() => false);
      for (const end = now() + STOP_WAIT_MS; now() < end; await Bun.sleep(100)) {
        const r = await refresh(id, by === "user");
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
      for (const j of running) {
        const bj = seen.get(j.id);
        if (!bj) await settle(j, null, undefined, true);
        else if (!bj.running) await settle(j, bj.exitCode, bj.logBytes, true);
        else if (bj.logBytes !== j.logBytes) store.setJob(j.id, { logBytes: bj.logBytes });
      }
      // Ended but never told: core stopped between recording the end and the notice.
      for (const j of unnotified) {
        const output = await tail(j.id);
        store.tx(() => {
          if (!store.markNotified(j.id) || !j.taskId) return;
          tasks.notify(j.taskId, { source: "job", ref: j.id, requestId: `job:${j.id}`, text: `${describe(j, now())}\nCommand: ${j.command}${output}`, job: statusOf(j, now()) }, "job", j.stopReason !== "user");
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
      }));
      const ids = new Set(jobs.map((j) => j.id));
      let listeners: ListenerSummary[] = [];
      let listenersError: string | undefined;
      try {
        listeners = (await box.listeners()).map((l) => ({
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
}
