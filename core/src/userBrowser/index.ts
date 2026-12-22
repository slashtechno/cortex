// The user's own browser as tasks use it: which connected browser a task works in, the sites it may use there, and the tool. The link carries the steps and grants hold the leave.
import { isIP } from "node:net";
import { siteOf, STOPPED, type GrantLength, type LinkState, type UserBrowserEvent } from "@cortex/shared";
import type { Grants } from "../grants/index.ts";
import type { Browser } from "../ports/browser.ts";
import { kindOf } from "../ports/connections.ts";
import type { Link } from "../ports/link.ts";
import type { Action, Store, Task } from "../store/index.ts";
import { userBrowser, type OtherBrowser, type ToolSpec } from "../tools/index.ts";

export type UserBrowser = ReturnType<typeof createUserBrowser>;

/** Builds the browser port over the link; main passes the real one and tests a fake. */
export type MakeUserBrowser = (o: { link: Link; connectionOf: (task: string) => string | null; sites: (task: string) => string[] }) => Browser;

/** `ours`: whether Cortex or one of its apps answers at a host. The user is signed in there, so a task could approve its own requests. */
export function createUserBrowser(o: { store: Store; link: Link; grants: Grants; make: MakeUserBrowser; ours: (host: string) => boolean; idleMs: () => number }) {
  const { store, link, grants } = o;
  type Who = Pick<Task, "id" | "parentId">;
  const stopped = new Set<string>();
  const idle = new Map<string, { connection: string; timer: ReturnType<typeof setTimeout> }>();

  const offered = (projectId: string) => store.projectConnections(projectId).filter((c) => kindOf(c.url) === "browser");

  /** The browser the user chose for the task; null when that is the isolated one, or the project no longer offers it. */
  function connectionOf(task: string): string | null {
    const t = store.task(task);
    return (t?.browser && offered(t.projectId).find((c) => c.id === t.browser)?.id) || null;
  }
  const nameOf = (c: string) => store.connection(c)?.name ?? "your browser";
  const scopes = (task: string): string[] => {
    const t = store.task(task);
    const c = connectionOf(task);
    return t && c ? grants.scopes(c, t) : [];
  };

  function site(task: Who, url: string): ReturnType<OtherBrowser["site"]> {
    const host = siteOf(url);
    if (!host) return { refusal: "Only http and https addresses open in the user's browser." };
    if (o.ours(host)) return { refusal: "Cortex's own pages and apps do not open in the user's browser." };
    const bare = host.replace(/^\[|\]$/g, "");
    // Cortex may answer at any of these.
    if (isIP(bare) || bare === "localhost" || bare.endsWith(".localhost")) return { refusal: "IP addresses and localhost do not open in the user's browser." };
    const c = connectionOf(task.id);
    if (!c) return { refusal: "The user's browser is no longer chosen for this task." };
    return stopped.has(c) ? { refusal: STOPPED } : { site: host, allowed: grants.allows(c, task, host), name: nameOf(c) };
  }

  link.onEvent((connection, body) => {
    const e = body as UserBrowserEvent;
    if (e.event !== "stopped") return;
    if (e.stopped) stopped.add(connection);
    else stopped.delete(connection);
    store.changed("connection", connection);
  });

  const browser = o.make({ link, connectionOf, sites: scopes });

  function letGo(task: string) {
    clearTimeout(idle.get(task)?.timer);
    idle.delete(task);
    void browser.close(task).catch(() => {});
  }
  /** Gives a task's tabs back to the user once it has not used them for a while and none of its steps waits on them; at once when the task no longer uses that browser. */
  function letGoLater(task: string) {
    clearTimeout(idle.get(task)?.timer);
    const connection = connectionOf(task);
    if (!connection) return letGo(task);
    const timer = setTimeout(() => (store.pendingActions(task).some((a) => a.tool === "user_browser") ? letGoLater(task) : letGo(task)), o.idleMs());
    timer.unref();
    idle.set(task, { connection, timer });
  }
  // A task deleted, or set to another browser. One in a step is not listed here; its end looks again.
  const unwatch = store.onChanged((resource) => {
    if (resource !== "task" && resource !== "connection") return;
    for (const [task, { connection }] of [...idle]) if (connectionOf(task) !== connection) letGo(task);
  });

  const other: OtherBrowser = {
    browser,
    // There is nothing to watch or take over from here: the user has the browser in front of them.
    live: {
      whenFree: async (task, signal, onWait) => {
        const c = connectionOf(task);
        if (!c || link.online(c)) return;
        onWait();
        await link.whenOnline(c, signal);
      },
      stale: () => false,
      fresh: () => {},
      handBack: async () => {},
      refresh: () => {},
    },
    site,
    name(task) {
      const c = connectionOf(task);
      return c ? nameOf(c) : undefined;
    },
    started(task) {
      clearTimeout(idle.get(task.id)?.timer);
      idle.delete(task.id);
    },
    ended(task, url) {
      const c = connectionOf(task.id);
      const s = url && siteOf(url);
      if (c && s) grants.use(c, task, s);
      letGoLater(task.id);
    },
  };

  const tool = userBrowser(other);

  return {
    /** The task's tools with the one browser the user chose, so the model never picks. */
    withBrowser(taskId: string, tools: Map<string, ToolSpec>): Map<string, ToolSpec> {
      if (!connectionOf(taskId)) return tools;
      const out = new Map(tools).set(tool.name, tool);
      out.delete("browser");
      return out;
    },
    stop: unwatch,
    stopped: (connection: string): LinkState["stopped"] => stopped.has(connection),

    /** The site a call the user approved was about, now allowed for as long as they said. */
    approved(a: Pick<Action, "id" | "taskId" | "tool" | "args">, length: GrantLength) {
      const task = store.task(a.taskId);
      if (a.tool !== "user_browser" || a.args.action !== "open" || !task) return;
      const s = site(task, String(a.args.url ?? ""));
      const c = connectionOf(task.id);
      const asked = store.events(task.id).findLast((e) => e.type === "tool.gated" && e.data.actionId === a.id);
      // The card named a browser; if the user has since chosen another, they did not allow the site there.
      if (c && "site" in s && !s.allowed && asked?.type === "tool.gated" && asked.data.target?.browser === s.name) grants.give(c, s.site, length, task);
    },

    /** The user is asked to do a step themselves: their own navigation must not be held. */
    handedOver(taskId: string) {
      const c = connectionOf(taskId);
      if (c && link.online(c)) void link.request(c, { op: "rest", task: taskId }).catch(() => {});
    },
  };
}
