// Background jobs: starting and promoting them, reading their logs, waiting for and stopping them, and keeping their rows in step with the box.
import { DAY_MS, type Activity, type JobStatus } from "@cortex/shared";
import type { Job, Store, Task } from "../store/index.ts";
import type { Box } from "../ports/box.ts";
import type { Tasks } from "../tasks/index.ts";
import { activity } from "./activity.ts";
import { createApps } from "./apps.ts";
import { describe, statusOf } from "./describe.ts";
import { createTracker, type ShellEnv } from "./track.ts";

export { AppRefused } from "./apps.ts";

export type Jobs = ReturnType<typeof createJobs>;

// One read of a job log: enough for a screen of output without filling a small window.
const READ_BYTES = 16 * 1024;
const POLL_MS = 500;
// How long a stop waits for the process to exit before reporting.
const STOP_WAIT_MS = 4000;

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";
/** Short ids, since a small model has to copy them back. */
const newJobId = () => `j_${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => ALPHABET[b % 36]).join("")}`;
const logPathOf = (id: string) => `.cortex/jobs/${id}.log`;

export function createJobs(o: {
  store: Store;
  box: Box;
  tasks: Tasks;
  limits: () => { jobsPerTask: number; appDays: number; commandSeconds: number; jobDays: number };
  /** The environment for a restarted app's secrets, for those that still exist. */
  shellEnv?: ShellEnv;
  now?: () => number;
  /** Tests only: overrides `commandSeconds`, which cannot go below 5 s. */
  promoteAfterMs?: number;
}) {
  const { store, box, tasks } = o;
  const now = o.now ?? Date.now;
  const shellEnv = o.shellEnv ? { shellEnv: o.shellEnv } : {};
  const tracker = createTracker({ store, box, tasks, jobDays: () => o.limits().jobDays, now, ...shellEnv });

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

  /** Stops a job. `by` "model": the caller tells the model; "user" or "expired": the task gets a notice without starting a run. */
  async function stop(id: string, by: "model" | "user" | "expired", task?: Task): Promise<Job | null> {
    const j = task ? owned(task, id) : store.job(id);
    if (j?.state !== "running") return j;
    store.setJob(id, { stopReason: by });
    tracker.forget(id);
    await box.stopJob(id).catch(() => false);
    for (const end = now() + STOP_WAIT_MS; now() < end; await Bun.sleep(100)) {
      const r = await tracker.refresh(id, by !== "model");
      if (r?.state !== "running") return r;
    }
    return store.job(id);
  }

  return {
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
      const j = (await tracker.refresh(id, false))!;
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
        const j = (await tracker.refresh(id, false))!;
        if (j.state !== "running" || now() >= end || signal.aborted) return j;
        await Promise.race([Bun.sleep(Math.min(POLL_MS, Math.max(0, end - now()))), new Promise((r) => signal.addEventListener("abort", r, { once: true }))]);
      }
    },

    stop,

    /** Brings every running row up to date with the box; ends are told to their tasks once. For boot and the tick. */
    async sync(): Promise<void> {
      const running = store.jobs({ state: "running" });
      const unnotified = store.jobs().filter((j) => j.state !== "running" && !j.notified);
      if (!running.length && !unnotified.length) return;
      const seen = new Map((await box.jobs()).map((b) => [b.id, b]));
      for (const j of running) await tracker.track(j, seen.get(j.id), true);
      // Ended but never told: core stopped between recording the end and the notice.
      for (const j of unnotified) await tracker.tell(j);
    },

    async log(id: string, from: number, max: number) {
      if (!store.job(id)) return null;
      return box.jobLog(id, from, max);
    },

    seen(id: string, cursor: number) {
      store.setJob(id, { uiCursor: cursor });
    },

    ...createApps({ store, box, tracker, appDays: () => o.limits().appDays, stop, now, ...shellEnv }),

    activity: (recent?: number): Promise<Activity> => activity(store, box, recent),
  };
}
