// Background jobs: starting and promoting them, reading their logs, waiting for and stopping them, and keeping their rows in step with the box.
import type { JobStatus, JobSummary } from "@cortex/shared";
import { appFolder, type Job, type Store, type Task } from "../store/index.ts";
import type { Box } from "../ports/box.ts";
import type { Tasks } from "../tasks/index.ts";
import { createApps } from "./apps.ts";
import { describe, statusOf } from "./describe.ts";
import { createTracker, withPort, type ShellEnv } from "./track.ts";

export type Jobs = ReturnType<typeof createJobs>;

// One read of a job log: enough for a screen of output without filling a small window.
const READ_BYTES = 16 * 1024;
const POLL_MS = 500;
// How long a stop waits for the process to exit before reporting.
const STOP_WAIT_MS = 4000;

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";
/** Short ids, since a small model has to copy them back. */
const newJobId = () => `j_${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => ALPHABET[b % 36]).join("")}`;

export function createJobs(o: {
  store: Store;
  box: Box;
  tasks: Tasks;
  limits: () => { commandSeconds: number };
  shellEnv: ShellEnv;
  now: () => number;
  /** Tests only: overrides `commandSeconds`, which cannot go below 5 s. */
  promoteAfterMs?: number;
}) {
  const { store, box, tasks, now } = o;
  const tracker = createTracker({ store, box, tasks, now, shellEnv: o.shellEnv });

  const owned = (task: Task, id: string): Job => {
    const j = store.job(id);
    if (!j || j.taskId !== task.id) throw new Error(`This task has no job ${id}. Use job with action "list" to see its jobs.`);
    return j;
  };

  /** Stops a job. `by` "model": the caller tells the model; "user" or "task" (another task): its task gets a notice without starting a run. */
  async function stop(id: string, by: "model" | "user" | "task", task?: Task): Promise<Job | null> {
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
    /** The variables a task's commands get. */
    env: (task: Pick<Task, "projectId">) => o.shellEnv(task.projectId),

    /** Starts a background command, or with `app` (from makeRoom) an app, in its own folder: the row first, then the process. */
    async start(task: Task, req: { id: string; command: string; cwd: string; timeoutSec?: number; app?: { name: string; port: number } }): Promise<Job> {
      const job = store.createJob({
        id: req.id,
        projectId: task.projectId,
        taskId: task.id,
        command: req.command,
        ...(req.app ? { app: req.app } : {}),
      });
      try {
        await box.startJob({
          id: req.id,
          command: req.command,
          cwd: req.app ? appFolder(req.app.name) : req.cwd,
          owner: { projectId: task.projectId, ...(req.app ? {} : { taskId: task.id }) },
          env: withPort(o.shellEnv(task.projectId), req.app?.port),
          ...(req.timeoutSec ? { timeoutSec: req.timeoutSec } : {}),
        });
      } catch (e) {
        // The box may have started it and only the reply was lost.
        void box.stopJob(req.id).catch(() => false);
        store.tx(() => {
          // An app that never ran has nothing to start again.
          if (req.app) return void store.deleteJob(req.id);
          store.endJob(req.id, { state: "failed", exitCode: null });
          store.markNotified(req.id);
        });
        throw e;
      }
      return job;
    },

    /** Records a foreground command the box kept running past the promotion time. */
    promoted(task: Task, id: string, command: string, startedAt: number): Job {
      return store.createJob({ id, projectId: task.projectId, taskId: task.id, command, startedAt });
    },

    status: (j: Job): JobStatus => statusOf(j, now()),
    describe: (j: Job) => describe(j, now()),

    list(task: Task): Job[] {
      return store.jobs({ taskId: task.id });
    },

    /** Every app, any task's, newest first. */
    apps: () => store.apps(),
    appByName: (name: string) => store.appByName(name.trim().toLowerCase()),
    /** The title of the task an app or job belongs to. */
    titleOf: (j: Job) => (j.taskId && store.task(j.taskId)?.title) || "untitled",
    /** An app's folder as commands and the file tools name it. */
    folderOf: (app: Job) => `${box.root}/${appFolder(app.name!)}`,

    /** The model's read: from its own cursor unless `from` is given; advances the cursor. */
    async read(task: Task, id: string, from?: number): Promise<{ job: Job; text: string; from: number; next: number; size: number }> {
      owned(task, id);
      const j = (await tracker.refresh(id, false))!;
      const start = from ?? j.modelCursor;
      const log = await box.jobLog(id, start, READ_BYTES);
      store.setJob(id, { modelCursor: log.next });
      return { job: store.job(id)!, ...log };
    },

    /** Another task's read of an app: the latest output, leaving its own task's place alone. */
    async peek(id: string, from?: number) {
      const j = (await tracker.refresh(id, false))!;
      return { job: j, ...(await box.jobLog(id, from ?? Math.max(0, j.logBytes - READ_BYTES), READ_BYTES)) };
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

    ...createApps({ store, box, tracker, stop }),

    /** The background commands running now, any task's; apps are listed apart. */
    commands: (): JobSummary[] =>
      store
        .jobs({ state: "running" })
        .filter((j) => !j.keep)
        .map((j) => ({ id: j.id, taskId: j.taskId, command: j.command, startedAt: j.startedAt })),
  };
}
