// Apps: jobs kept running under a name and a port until stopped or deleted, by the user or any task.
import type { Job, Store } from "../store/index.ts";
import type { Box } from "../ports/box.ts";
import type { BulkResult, Listener } from "@cortex/shared";
import type { Tracker } from "./track.ts";

/** A hostname label: lowercase letters, digits and inner hyphens. */
const APP_NAME = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
/** The box daemon's own port is never an app's. */
const BOX_PORT = 8793;

export function createApps(o: { store: Store; box: Box; tracker: Tracker; stop: (id: string, by: "user" | "task") => Promise<Job | null> }) {
  const { store, box, tracker } = o;

  /** Why this task cannot start an app under a name and port, or null when it can. `mine`: its own app of that name, which the new one replaces. */
  function refusal(name: string, port: number, taskId: string, mine: Job | null): string | null {
    if (!APP_NAME.test(name)) return "An app name is 1 to 40 lowercase letters, digits or hyphens, starting and ending with a letter or digit.";
    if (!Number.isInteger(port) || port < 1 || port > 65_535 || port === BOX_PORT) return `Port ${port} cannot be an app's port.`;
    if (!mine && store.appByName(name)) return `Another task's app is already named ${name}. Delete it with job (app: "${name}"), then start this one; or choose another name.`;
    const clash = store.apps().find((a) => a.port === port && a.state === "running" && a.id !== mine?.id);
    if (clash?.taskId === taskId) return `This task's app ${clash.name} already uses port ${port}. Start it with name ${clash.name} to replace it, stop it with job, or choose another port.`;
    if (clash) return `App ${clash.name} already uses port ${port}. Stop it with job (app: "${clash.name}"), or choose another port.`;
    return null;
  }

  /** Why a port is taken, naming this task's own command when it holds it. */
  function heldBy(l: Listener, taskId: string): string {
    const job = l.owner?.taskId === taskId && l.owner.jobId ? store.job(l.owner.jobId) : null;
    if (job?.state === "running") return `Port ${l.port} is in use by this task's job ${job.id}. Stop it with job, then start the app; or choose another port.`;
    return `Port ${l.port} is already in use by another program. Choose another port.`;
  }

  /** The app, running; null when there is none. */
  async function startApp(id: string): Promise<Job | null> {
    const j = store.job(id);
    if (!j?.keep) return null;
    if (j.state === "running") return j;
    await tracker.start(j);
    return store.job(id);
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
    startApp,

    deleteApp,

    /**
     * Before a task starts an app: why it cannot, or room made by replacing the task's own app of that name.
     * A port another program listens on is refused, since the app would bind beside it and never be reached.
     */
    async makeRoom(taskId: string, app: { name: string; port: number }): Promise<{ refused: string } | { app: { name: string; port: number }; replaced: boolean }> {
      const name = app.name.trim().toLowerCase();
      const own = store.appByName(name);
      const mine = own?.taskId === taskId ? own : null;
      const refused = refusal(name, app.port, taskId, mine);
      if (refused) return { refused };
      // A box that cannot list its ports leaves the check to the app's own error.
      const taken = await box.listeners().then(
        (ls) => ls.find((l) => l.port === app.port && !(mine && l.owner?.jobId === mine.id)),
        () => undefined,
      );
      if (taken) return { refused: heldBy(taken, taskId) };
      if (mine) await deleteApp(mine.id);
      return { app: { name, port: app.port }, replaced: !!mine };
    },

    /** Stop, Start or Delete on several apps for the user; each goes on alone, so one failure leaves the rest done. */
    async bulkApps(action: "stop" | "start" | "delete", ids: string[]): Promise<BulkResult> {
      let count = 0;
      const failed: BulkResult["failed"] = [];
      for (const id of ids) {
        const j = store.job(id);
        if (!j?.keep) continue;
        try {
          if (action === "delete") await deleteApp(id);
          else if (action === "start" && j.state !== "running") await startApp(id);
          else if (action === "stop" && j.state === "running") await o.stop(id, "user");
          else continue;
          count++;
        } catch (e) {
          failed.push({ name: j.name ?? id, error: e instanceof Error ? e.message : String(e) });
        }
      }
      return { count, failed };
    },
  };
}
