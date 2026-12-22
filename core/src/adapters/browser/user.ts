// The browser port over the user's own Chrome: the same agent-browser steps, sent through the relay and the link to the extension, on the sites a task may use.
import { siteOf, type UserBrowserEvent } from "@cortex/shared";
import type { Browser } from "../../ports/browser.ts";
import { LinkLost, type Link } from "../../ports/link.ts";
import { agentBrowser } from "./index.ts";
import { startRelay } from "./relay.ts";

/** `connectionOf`: the connected browser a task uses. `sites`: what the task may use there now. */
export function userBrowser(o: { link: Link; connectionOf: (task: string) => string | null; sites: (task: string) => string[]; owner?: string }): Browser {
  const { link } = o;
  const held = new Map<string, string>();
  // The tasks with tabs in a browser, and the sites it was last told for each, so it hears only of changes.
  const inUse = new Map<string, { connection: string; sites: string }>();
  // Tasks whose browser restarted: agent-browser must start over with the tabs that are left.
  const stale = new Set<string>();
  const need = (task: string) => {
    const c = o.connectionOf(task);
    if (!c) throw new Error("The user's browser is no longer chosen for this task.");
    return c;
  };
  let started: ReturnType<typeof startRelay> | undefined;
  const relay = () => (started ??= startRelay((task, r) => link.request(need(task), r)));

  /** An offline browser learns it when it is back, from the list of tasks still in use. */
  const release = (connection: string, task: string) => {
    if (link.online(connection)) void link.request(connection, { op: "release", task }).catch(() => {});
  };

  link.onReady((connection, fresh) => {
    const tasks = [...inUse].filter(([, u]) => u.connection === connection).map(([task]) => task);
    void link.request(connection, { op: "keep", tasks }).catch(() => {});
    if (!fresh) return;
    for (const task of tasks) {
      stale.add(task);
      started?.restart(task);
    }
  });
  link.onEvent((_connection, body) => {
    const e = body as UserBrowserEvent;
    if (e.event === "held") held.set(e.task, e.url);
    started?.event(e);
  });

  return agentBrowser({
    owner: `user-${o.owner ?? process.pid}`,
    attach: {
      async before(task, signal) {
        const connection = need(task);
        const used = inUse.get(task);
        const moved = !!used && used.connection !== connection;
        // Before the wait, so the browser the user turned away from is let go at once.
        if (moved) {
          inUse.delete(task);
          release(used.connection, task);
        }
        await link.whenOnline(connection, signal);
        const over = stale.delete(task) || moved;
        if (over) started?.restart(task);
        const sites = o.sites(task).join(" ");
        if (over || inUse.get(task)?.sites !== sites) {
          await link.request(connection, { op: "sites", task, sites: o.sites(task) });
          inUse.set(task, { connection, sites });
        }
        return over;
      },
      endpoint: (task) => relay().endpoint(task),
      allowed: (task, url) => o.sites(task).includes(siteOf(url) ?? ""),
      held(task) {
        const url = held.get(task) ?? null;
        held.delete(task);
        return url;
      },
      failure: (task, e) =>
        link.online(o.connectionOf(task) ?? "")
          ? e
          : new LinkLost("The connection to the user's browser dropped during this step, so it may or may not have happened. Read the page before doing it again."),
      closed(task) {
        const used = inUse.get(task);
        held.delete(task);
        stale.delete(task);
        inUse.delete(task);
        if (used) release(used.connection, task);
      },
    },
  });
}
