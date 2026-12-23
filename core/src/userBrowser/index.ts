// The user's own browser as tasks use it: which connected browser a task works in, the sites the user allows there, and the tool. The browser keeps that list and holds every step to it; core's copy only decides whether to ask.
import { ADDED, siteOf, type LinkState, type UserBrowserEvent, type UserTab } from "@cortex/shared";
import { createBrowserLive } from "../browser/live.ts";
import type { Browser } from "../ports/browser.ts";
import { kindOf } from "../ports/connections.ts";
import type { Link } from "../ports/link.ts";
import type { Store } from "../store/index.ts";
import { userBrowser, type OtherBrowser, type ToolSpec } from "../tools/index.ts";

export type UserBrowser = ReturnType<typeof createUserBrowser>;

/** Builds the browser port over the link; main passes the real one and tests a fake. */
export type MakeUserBrowser = (o: { link: Link; connectionOf: (task: string) => string | null; allowed: (task: string, url: string) => boolean }) => Browser;

/** A reload of the Cortex tab, or a restart of core, drops the link for a moment. */
const GRACE_MS = 10_000;

/** `allowed`: the site a waiting call asked for is allowed now, so it can go on. `ours`: whether Cortex or one of its apps answers at a host. The user is signed in there, so a task could approve its own requests. */
export function createUserBrowser(o: {
  store: Store;
  link: Link;
  allowed: (actionId: string) => void;
  make: MakeUserBrowser;
  ours: (host: string) => boolean;
  idleMs: () => number;
  graceMs?: number | undefined;
}) {
  const { store, link } = o;
  /** The sites each browser last said its user allows. */
  const told = new Map<string, NonNullable<LinkState["sites"]>>();
  /** The sites each was last told that tasks wait for; forgotten when it speaks, as it may have restarted. */
  const asked = new Map<string, string>();
  const idle = new Map<string, { connection: string; timer: ReturnType<typeof setTimeout> }>();

  const offered = (projectId: string) => store.projectConnections(projectId).filter((c) => kindOf(c.url) === "browser");

  /** The browser the user chose for the task; null when that is the isolated one, or the project no longer offers it. */
  function connectionOf(task: string): string | null {
    const t = store.task(task);
    return (t?.browser && offered(t.projectId).find((c) => c.id === t.browser)?.id) || null;
  }
  const nameOf = (c: string) => store.connection(c)?.name ?? "your browser";
  function site(task: string, url: string): ReturnType<OtherBrowser["site"]> {
    const host = siteOf(url);
    if (!host) return { refusal: "Only https addresses open in the user's browser, and not IP addresses or localhost." };
    if (o.ours(host)) return { refusal: "Cortex's own pages and apps do not open in the user's browser." };
    const c = connectionOf(task);
    if (!c) return { refusal: "The user's browser is no longer chosen for this task." };
    const sites = told.get(c);
    // Before the browser has said, the step goes to it, and it refuses what is not allowed.
    return { site: host, allowed: !sites || sites.always.includes(host) || sites.now.includes(host), name: nameOf(c) };
  }

  /** Lets go on what waited for a site the user has allowed since, and tells each browser what still waits. */
  function review() {
    const asks = new Map([...told.keys()].filter(link.online).map((c) => [c, new Set<string>()]));
    for (const a of asks.size ? store.allPending() : []) {
      const c = a.tool === "user_browser" ? connectionOf(a.taskId) : null;
      // The gate asks about an address only while its site is not allowed.
      if (!c || a.args.action !== "open") continue;
      const s = site(a.taskId, String(a.args.url ?? ""));
      if ("refusal" in s) continue;
      if (s.allowed) o.allowed(a.id);
      else asks.get(c)?.add(s.site);
    }
    for (const [c, sites] of asks) {
      const list = [...sites];
      if (asked.get(c) === list.join()) continue;
      asked.set(c, list.join());
      void link.request(c, { op: "asks", sites: list }).catch(() => {});
    }
  }
  // Listeners run while the change is still being told, and several come at once.
  let due = false;
  const reviewSoon = () => {
    if (due) return;
    due = true;
    queueMicrotask(() => ((due = false), review()));
  };

  link.onEvent((connection, body) => {
    const e = body as UserBrowserEvent;
    if (e.event !== "sites") return;
    told.set(connection, { always: e.always, now: e.now });
    asked.delete(connection);
    store.changed("connection", connection);
    reviewSoon();
  });
  /** The user is asked to do a step themselves: their own navigation must not be held. */
  function handOver(task: string) {
    const c = connectionOf(task);
    if (c && link.online(c)) void link.request(c, { op: "rest", task }).catch(() => {});
  }
  const unhear = store.onEvent((task, e) => {
    if (e.type === "action.settled" || (e.type === "tool.gated" && e.data.target?.grant)) return reviewSoon();
    if (e.type !== "tool.gated" || e.data.verdict !== "ask" || !e.data.actionId) return;
    const a = store.action(e.data.actionId);
    if (a?.tool === "user_browser" && a.args.action === "handover") handOver(task);
  });

  const browser = o.make({
    link,
    connectionOf,
    allowed: (task, url) => {
      const s = site(task, url);
      return "site" in s && s.allowed;
    },
  });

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
  const unwatch = store.onChanged((resource, id) => {
    if (resource !== "task" && resource !== "connection") return;
    for (const [task, { connection }] of [...idle]) if (connectionOf(task) !== connection) letGo(task);
    if (resource === "task") return reviewSoon();
    if (!store.connection(id)) told.delete(id);
  });

  /** The name of the browser the user chose for a task, when it is theirs. */
  const chosen = (task: string) => {
    const c = connectionOf(task);
    return c ? nameOf(c) : undefined;
  };

  const handingOver = (task: string) => store.pendingActions(task).some((a) => a.tool === "user_browser" && a.args.action === "handover");
  // Not while the user does a step themselves, such as a sign-in: showing the page would hold it to the allowed sites.
  const shown: Browser = { ...browser, live: async (task) => (link.online(connectionOf(task) ?? "") && !handingOver(task) ? browser.live(task) : null) };
  const view = createBrowserLive({ browser: shown, waiting: () => false, idleMs: o.idleMs, watching: chosen });

  const other: OtherBrowser = {
    browser,
    // Nothing is taken over from here, so a step waits only for the browser to be there.
    live: {
      whenFree: async (task, signal, onWait) => {
        const c = connectionOf(task);
        if (!c || link.online(c)) return;
        onWait();
        // Mid-task it is likely asleep and comes back; before the first page it may not be there at all.
        if (browser.lastPage(task)) return link.whenOnline(c, signal);
        const soon = AbortSignal.timeout(o.graceMs ?? GRACE_MS);
        await link.whenOnline(c, AbortSignal.any([signal, soon])).catch((e) => {
          if (signal.aborted || !soon.aborted) throw e;
          throw new Error(`${nameOf(c)} is offline: Cortex is not open there, or its extension is off or not installed. Go on without it where you can, and tell the user what needs it.`);
        });
      },
      stale: () => false,
      fresh: () => {},
      handBack: async () => {},
      refresh: view.refresh,
    },
    site(task, url) {
      const s = site(task, url);
      // Offline it cannot be asked to allow a site, so the step goes on to wait for it or fail.
      return "site" in s && !link.online(connectionOf(task) ?? "") ? { ...s, allowed: true } : s;
    },
    name: chosen,
    sites(task) {
      const s = told.get(connectionOf(task) ?? "");
      return s ? [...s.now, ...s.always] : [];
    },
    added: (task, signal) => link.request<UserTab[]>(connectionOf(task) ?? "", { op: "tabs", task: ADDED }, signal),
    async take(task, tab, signal) {
      const taken = await link.request<UserTab>(connectionOf(task) ?? "", { op: "take", task, tab }, signal);
      const t = (await browser.tabs(task, signal)).findLast((x) => x.url === taken.url);
      if (!t) throw new Error("The tab moved on as it was taken. List the tabs again.");
      return browser.step(task, { kind: "tab", id: t.id }, signal);
    },
    started(task) {
      clearTimeout(idle.get(task)?.timer);
      idle.delete(task);
    },
    ended: letGoLater,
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
    stop: () => (unwatch(), unhear()),
    chosen,
    /** What the pane shows of a task's page. */
    connect: view.connect,
    sites: (connection: string): LinkState["sites"] => told.get(connection) ?? null,
  };
}
