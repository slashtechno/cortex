// Follows running jobs against the box: records an end, tells the owning task once, and restarts a kept app after a delay that grows while it crashes.
import type { BoxJob, JobState } from "@cortex/shared";
import { folderOf, type Job, type Store } from "../store/index.ts";
import type { Box } from "../ports/box.ts";
import type { Tasks } from "../tasks/index.ts";
import { describe, statusOf } from "./describe.ts";

export type Tracker = ReturnType<typeof createTracker>;
/** The variables of a project's commands. */
export type ShellEnv = (projectId: string) => Record<string, string>;
/** An app also gets the port it was given. */
export const withPort = (env: Record<string, string>, port: number | null | undefined) => (port ? { ...env, PORT: String(port) } : env);

// The end of a job's output quoted in its notice.
const NOTICE_TAIL = 2000;

// An app that ends this soon after starting counts as crashing, and waits longer before each restart.
const QUICK_EXIT_MS = 30_000;
const FIRST_DELAY_MS = 5_000;
const MAX_DELAY_MS = 5 * 60_000;
const delayFor = (failures: number) => (failures === 0 ? 0 : Math.min(FIRST_DELAY_MS * 2 ** (failures - 1), MAX_DELAY_MS));

export function createTracker(o: { store: Store; box: Box; tasks: Tasks; shellEnv: ShellEnv; now: () => number }) {
  const { store, box, tasks, now } = o;
  const backoff = new Map<string, { failures: number; notBefore: number; pending: boolean }>();

  const endState = (j: Job, exitCode: number | null): Exclude<JobState, "running"> => (j.stopReason ? "stopped" : exitCode === 0 ? "done" : exitCode === null ? "lost" : "failed");
  // An app's end, or one someone asked for, is noted without starting a run.
  const startsRun = (j: Job) => !j.keep && !j.stopReason;

  /** Appends the end's notice to the owning task, once, with the end of the job's output. */
  async function tell(j: Job): Promise<void> {
    const log = await box.jobLog(j.id, -NOTICE_TAIL, NOTICE_TAIL).catch(() => null);
    const output = log?.text.trim() ? `\n${log.from > 0 ? "Last output:" : "Output:"}\n${log.text.trimEnd()}` : "";
    store.tx(() => {
      if (!store.markNotified(j.id) || !j.taskId) return;
      tasks.notify(j.taskId, { source: "job", ref: j.id, requestId: `job:${j.id}`, text: `${describe(j, now())}\nCommand: ${j.command}${output}`, job: statusOf(j, now()) }, "job", startsRun(j));
    });
  }

  /** Records an end the box reported. `notify`: tell the owning task (and start a run unless the user stopped it). */
  async function settle(j: Job, exitCode: number | null, logBytes: number | undefined, notify: boolean): Promise<void> {
    const state = endState(j, exitCode);
    if (!store.endJob(j.id, { state, exitCode, ...(logBytes !== undefined ? { logBytes } : {}) })) return;
    if (notify) await tell(store.job(j.id)!);
    else store.markNotified(j.id);
  }

  /** Starts an app's process again: in its task's folder and project now, which a move may have changed, with the variables its project has now. */
  async function restart(j: Job, crashed: boolean): Promise<void> {
    const t = j.taskId ? store.task(j.taskId) : null;
    const env = withPort(o.shellEnv((t ?? j).projectId), j.port);
    await box.restartJob(j.id, { ...(t ? { cwd: folderOf(t), projectId: t.projectId } : {}), env });
    store.restartedJob(j.id, now(), crashed);
  }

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
      await restart(j, true);
    } catch (e) {
      console.error(`core: could not restart app ${j.name ?? j.id}: ${e instanceof Error ? e.message : e}`);
    }
  }

  /** The box's view of a running row: kept jobs restart, others settle when they ended. */
  async function track(j: Job, bj: BoxJob | undefined, notify: boolean): Promise<void> {
    if (j.keep && !j.stopReason && bj) {
      if (!bj.running) await supervise(j);
      else {
        if (now() - j.startedAt > QUICK_EXIT_MS) backoff.delete(j.id);
        if (bj.logBytes !== j.logBytes) store.setJob(j.id, { logBytes: bj.logBytes });
      }
      return;
    }
    if (!bj) await settle(j, null, undefined, notify);
    else if (!bj.running) await settle(j, bj.exitCode, bj.logBytes, notify);
    else if (bj.logBytes !== j.logBytes) store.setJob(j.id, { logBytes: bj.logBytes });
  }

  return {
    track,
    tell,

    /** Starts a stopped app again under the same row. */
    async start(j: Job): Promise<void> {
      await restart(j, false);
      backoff.delete(j.id);
    },

    /** The box's view of one job, settled if it ended. `notify` false when the caller tells the model itself. */
    async refresh(id: string, notify: boolean): Promise<Job | null> {
      const j = store.job(id);
      if (j?.state !== "running") return j;
      await track(
        j,
        (await box.jobs()).find((b) => b.id === id),
        notify,
      );
      return store.job(id);
    },

    /** Forgets a job's crash count, when it is stopped or deleted. */
    forget: (id: string) => void backoff.delete(id),
  };
}
