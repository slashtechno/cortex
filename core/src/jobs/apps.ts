// Apps: jobs kept running under a name and a port until they expire, and started, extended or deleted by the user.
import { DAY_MS } from "@cortex/shared";
import type { Job, Store } from "../store/index.ts";
import type { Box } from "../ports/box.ts";
import type { Listener } from "@cortex/shared";
import { restartOf, type ShellEnv, type Tracker } from "./track.ts";

/** A hostname label: lowercase letters, digits and inner hyphens. */
const APP_NAME = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
/** The box daemon's own port is never an app's. */
const BOX_PORT = 8793;

export class AppRefused extends Error {}

export function createApps(o: {
  store: Store;
  box: Box;
  tracker: Tracker;
  appDays: () => number;
  stop: (id: string, by: "user" | "expired") => Promise<Job | null>;
  shellEnv: ShellEnv;
  now: () => number;
}) {
  const { store, box, tracker, now } = o;

  /** Why a name and port cannot be an app's, or null when they can. `taskId`: the task starting it, told how to reuse its own app. */
  function checkApp(app: { name: string; port: number }, id?: string, taskId?: string): string | null {
    const name = app.name.trim().toLowerCase();
    if (!APP_NAME.test(name)) return "An app name is 1 to 40 lowercase letters, digits or hyphens, starting and ending with a letter or digit.";
    if (!Number.isInteger(app.port) || app.port < 1 || app.port > 65_535 || app.port === BOX_PORT) return `Port ${app.port} cannot be an app's port.`;
    const other = store.appByName(name);
    if (other && other.id !== id) return `Another app is already named ${name}. Delete it under Apps in Tasks or choose another name.`;
    const clash = store.apps().find((a) => a.port === app.port && a.state === "running" && a.id !== id);
    if (clash && clash.taskId === taskId) return `This task's app ${clash.name} already uses port ${app.port}. Start it with name ${clash.name} to replace it, or choose another port.`;
    if (clash) return `App ${clash.name} already uses port ${app.port}.`;
    return null;
  }

  /** Why a port is taken, naming what this task can stop itself: its running job, or a process left by one that ended. */
  function heldBy(l: Listener, taskId: string): string {
    const job = l.owner?.taskId === taskId && l.owner.jobId ? store.job(l.owner.jobId) : null;
    if (job?.state === "running") return `Port ${l.port} is in use by this task's job ${job.id}. Stop it with job, then start the app; or choose another port.`;
    if (l.owner?.taskId === taskId && l.pid) return `Port ${l.port} is in use by process ${l.pid}, which this task started. Stop it with kill ${l.pid}, then start the app; or choose another port.`;
    return `Port ${l.port} is already in use by another program. Choose another port.`;
  }

  /** Stops the app, then removes its row and its log. */
  async function deleteApp(id: string): Promise<boolean> {
    const j = store.job(id);
    if (!j?.keep) return false;
    if (j.state === "running") await o.stop(id, "user");
    store.deleteJob(id);
    tracker.forget(id);
    await box.forgetJobs([id]).catch(() => []);
    return true;
  }

  return {
    checkApp,

    /** Marks a running job as an app: kept running across exits and box restarts until it expires. */
    keep(id: string, app: { name: string; port: number }): Job {
      const refused = checkApp(app, id);
      if (refused) throw new AppRefused(refused);
      const name = app.name.trim().toLowerCase();
      const j = store.job(id);
      if (j?.state !== "running") throw new AppRefused("Only a running job can become an app.");
      if (!store.markApp(id, { name, port: app.port, expiresAt: now() + o.appDays() * DAY_MS })) throw new AppRefused("Only a running job can become an app.");
      return store.job(id)!;
    },

    /** Starts a stopped app again, with a fresh expiry. */
    async startApp(id: string): Promise<Job | null> {
      const j = store.job(id);
      if (!j?.keep) return null;
      if (j.state === "running") return j;
      const env = j.secrets.length ? o.shellEnv(j.secrets, { jobId: j.id, taskId: j.taskId }) : undefined;
      await box.restartJob(id, restartOf(store, j, env));
      store.reopenApp(id, { startedAt: now(), expiresAt: now() + o.appDays() * DAY_MS });
      tracker.forget(id);
      return store.job(id);
    },

    /** Moves a running app's expiry to the app lifetime from now. */
    extendApp(id: string): Job | null {
      const j = store.job(id);
      if (!j?.keep) return null;
      store.setAppExpiry(id, now() + o.appDays() * DAY_MS);
      return store.job(id);
    },

    deleteApp,

    /**
     * Before a task starts an app: why it cannot, or room made by replacing the task's own app of that name.
     * A port another program listens on is refused, since the app would bind beside it and never be reached.
     */
    async makeRoom(taskId: string, app: { name: string; port: number }): Promise<{ refused: string } | { replaced: string | null }> {
      const own = store.appByName(app.name.trim().toLowerCase());
      const mine = own?.taskId === taskId ? own : null;
      const refused = checkApp(app, mine?.id, taskId);
      if (refused) return { refused };
      // A box that cannot list its ports leaves the check to the app's own error.
      const taken = await box.listeners().then(
        (ls) => ls.find((l) => l.port === app.port && l.owner?.jobId !== mine?.id),
        () => undefined,
      );
      if (taken) return { refused: heldBy(taken, taskId) };
      if (mine) await deleteApp(mine.id);
      return { replaced: mine?.name ?? null };
    },

    /** Stops running apps whose time is up. For the slow tick. */
    async expire(): Promise<number> {
      const due = store.expiredApps();
      for (const j of due) await o.stop(j.id, "expired");
      return due.length;
    },
  };
}
