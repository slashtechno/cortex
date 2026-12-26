// Apps: jobs kept running under a name, on a port of their own, until stopped or deleted, by the user or any task.
import type { Job, Store } from "../store/index.ts";
import type { Box } from "../ports/box.ts";
import { answers, type BulkResult } from "@cortex/shared";
import type { Tracker } from "./track.ts";

/** A hostname label: lowercase letters, digits and inner hyphens. */
const APP_NAME = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
/** Apps' ports: above those programs choose for themselves, below those Linux gives outgoing connections (32768 up). */
const FIRST_PORT = 20_000;
const PORTS = 10_000;
// 10 s: enough for a server to start. One that first installs packages is reported as not answering yet.
const ANSWER_CHECKS = 20;
const CHECK_EVERY_MS = 500;

/** A random free port: a port is a browser origin, so a new app must not get a deleted one's saved data. */
function freePort(taken: Set<number>): number {
  const free = Array.from({ length: PORTS }, (_, i) => FIRST_PORT + i).filter((p) => !taken.has(p));
  return free[Math.floor(Math.random() * free.length)]!;
}

export function createApps(o: { store: Store; box: Box; tracker: Tracker; stop: (id: string, by: "model" | "user" | "task") => Promise<Job | null> }) {
  const { store, box, tracker } = o;

  /** The app, running; null when there is none. */
  async function startApp(id: string): Promise<Job | null> {
    const j = store.job(id);
    if (!j?.keep) return null;
    if (j.state === "running") return j;
    await tracker.start(j);
    return store.job(id);
  }

  /** Stops the app, then removes its row and its log; returns how it ended, null when there is none. `by`: as for stop. */
  async function deleteApp(id: string, by: "model" | "user" | "task"): Promise<Job | null> {
    const j = store.job(id);
    if (!j?.keep) return null;
    const ended = j.state === "running" ? await o.stop(id, by) : j;
    store.deleteJob(id);
    tracker.forget(id);
    await box.forgetJobs([id]).catch(() => []);
    return ended;
  }

  return {
    startApp,

    deleteApp,

    /**
     * Before a task starts an app: why it cannot have the name, or its name and port, with the task's own app of that name removed.
     * The port is the replaced app's, or one no app has, stopped ones included, and nothing listens on.
     */
    async makeRoom(taskId: string, asked: string): Promise<{ refused: string } | { app: { name: string; port: number }; replaced: Job | null }> {
      const name = asked.trim().toLowerCase();
      if (!APP_NAME.test(name)) return { refused: "An app name is 1 to 40 lowercase letters, digits or hyphens, starting and ending with a letter or digit." };
      const mine = store.appByName(name);
      if (mine && mine.taskId !== taskId) return { refused: `Another task's app is already named ${name}. Choose another name.` };
      const listening = (await box.listeners().catch(() => null)) ?? [];
      const taken = new Set([
        ...store
          .apps()
          .filter((a) => a.id !== mine?.id)
          .map((a) => a.port!),
        ...listening.filter((l) => !mine || l.owner?.jobId !== mine.id).map((l) => l.port),
      ]);
      const port = mine && !taken.has(mine.port!) ? mine.port! : freePort(taken);
      return { app: { name, port }, replaced: mine && (await deleteApp(mine.id, "model")) };
    },

    /** Waits a little for a started app to answer where the user opens it; null when the box cannot tell. */
    async answers(app: Job, signal: AbortSignal): Promise<boolean | null> {
      for (let left = ANSWER_CHECKS; ; left--) {
        const yes = answers(await box.listeners().catch(() => null), app);
        if (yes !== false || !left || signal.aborted) return yes;
        await Bun.sleep(CHECK_EVERY_MS);
      }
    },

    /** Stop, Start or Delete on several apps for the user; each goes on alone, so one failure leaves the rest done. */
    async bulkApps(action: "stop" | "start" | "delete", ids: string[]): Promise<BulkResult> {
      let count = 0;
      const failed: BulkResult["failed"] = [];
      for (const id of ids) {
        const j = store.job(id);
        if (!j?.keep) continue;
        try {
          if (action === "delete") await deleteApp(id, "user");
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
