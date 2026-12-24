// The tabs Cortex may use are those in its tab group: the ones it opens and the ones the user adds. Taking one out of the group takes it from Cortex. Each command is checked against the sites the user allows, and a page may not leave for another.
import { ADDED, createTurns, type UserBrowserEvent, type UserBrowserRequest, type UserTab } from "@cortex/shared";
import { createMarks } from "./marks.ts";
import { commandPolicy, eventPassed, setsUp, watches } from "./policy.ts";
import type { Sites } from "./sites.ts";
import { session, type Tasks } from "./state.ts";

// Chrome's bar shows in every window while a debugger is attached, so it is let go soon after the last step.
const IDLE_MS = 30_000;
// How long a tab must stay in or out of the group to count: a drag passes over it.
const SETTLE_MS = 300;
const LOOK = { title: "Cortex", color: "grey" } as const;

type Frame = { frame: { id: string; url: string }; childFrames?: Frame[] };
const flat = (f: Frame): Frame[] => [f, ...(f.childFrames ?? []).flatMap(flat)];

async function framesOf(target: chrome.debugger.DebuggerSession): Promise<Frame["frame"][]> {
  return flat(((await chrome.debugger.sendCommand(target, "Page.getFrameTree")) as { frameTree: Frame }).frameTree).map((f) => f.frame);
}

/** `frames`: sessions of allowed frames in other processes. `nested`: every frame that another holds; one not listed counts as the page itself. */
type Attached = { ready: Promise<void>; frames: Set<string>; nested: Set<string> };

/** `ready`: the sites are read. `changed`: the tabs or the sites allowed for now did. `worked`: work in a tab started or ended. */
export function createTabs(o: { sites: Sites; ready: Promise<unknown>; off: () => void; changed: () => void; worked: () => void; tell: (e: UserBrowserEvent) => void }) {
  const { sites } = o;
  let tasks: Tasks = {};
  // Tabs the user added that a task took: never closed, only given back.
  let taken: number[] = [];
  let group: number | undefined;
  // Before the sites are read, a tab that closes could not end what it was allowed.
  const loaded = Promise.all([session.get().then((s) => ((tasks = s.tasks ?? {}), (taken = s.taken ?? []), (group = s.group))), o.ready]);
  const attached = new Map<number, Attached>();
  const marks = createMarks();
  const showMarks = (tab: number) => void marks.show(tab, () => attached.has(tab));
  const setup = new Map<number, Map<string, Record<string, unknown>>>();
  let idle: ReturnType<typeof setTimeout> | undefined;

  const save = () => session.set({ tasks, taken, ...(group === undefined ? {} : { group }) });
  const ownerOf = (tab: number) => Object.keys(tasks).find((t) => tasks[t]!.includes(tab));
  const allowed = (url: string | undefined) => !url || url === "about:blank" || sites.allows(url);
  /** Where a tab is on a site not allowed, as when the user signs in, is not told. */
  const shown = (t: chrome.tabs.Tab): UserTab => (allowed(t.url) ? { tab: t.id!, url: t.url || "about:blank", title: t.title ?? "" } : { tab: t.id!, url: "about:blank", title: "" });

  function ended(tab: number) {
    attached.delete(tab);
    marks.hide(tab);
    o.worked();
  }
  const detach = (tab: number) => (ended(tab), chrome.debugger.detach({ tabId: tab }).catch(() => {}));

  /** The tab is no longer Cortex's: it leaves the group and stays open for the user. */
  async function letGo(tab: number) {
    const task = ownerOf(tab);
    if (task === undefined) return;
    tasks[task]! = tasks[task]!.filter((t) => t !== tab);
    taken = taken.filter((t) => t !== tab);
    setup.delete(tab);
    if (attached.has(tab)) await detach(tab);
    await Promise.all([save(), sites.left(tab)]);
    if ((await chrome.tabs.get(tab).catch(() => null))?.groupId === group) await chrome.tabs.ungroup(tab).catch(() => {});
    o.tell({ event: "closed", task, tab });
    o.changed();
  }

  /** Takes apart any other group that looks like Cortex's, as one left from before a restart: nothing in it is Cortex's any more. */
  async function clean() {
    for (const g of await chrome.tabGroups.query(LOOK)) {
      if (g.id === group) continue;
      const ids = (await chrome.tabs.query({ groupId: g.id })).flatMap((t) => t.id ?? []);
      if (ids.length) await chrome.tabs.ungroup(ids as [number, ...number[]]).catch(() => {});
    }
  }

  async function toGroup(tab: number) {
    // The group closes with its last tab.
    const there = group !== undefined && (await chrome.tabGroups.get(group).catch(() => null));
    group = await chrome.tabs.group({ tabIds: [tab], ...(there ? { groupId: group } : {}) });
    if (there) return;
    await chrome.tabGroups.update(group, LOOK).catch(() => {});
    await clean();
  }
  // In turn, or two first tabs would each make a group.
  const inTurn = createTurns();

  async function adopt(task: string, tab: number) {
    (tasks[task] ??= []).push(tab);
    await inTurn(() => toGroup(tab));
    await save();
    await sites.used(tab, (await chrome.tabs.get(tab)).url ?? "");
    o.changed();
  }

  /** The user gives Cortex a tab, and with it its site for as long as the tab stays. `expected`: the site the user saw; a page that has moved on since, or cannot be used, leaves the group again. */
  async function share(tab: number, expected: string | null): Promise<boolean> {
    if (ownerOf(tab) !== undefined) return true;
    const site = sites.site((await chrome.tabs.get(tab)).url);
    if (!site || site !== expected) {
      await chrome.tabs.ungroup(tab).catch(() => {});
      return false;
    }
    await sites.allow(site, "now", tab);
    await adopt(ADDED, tab);
    return true;
  }

  const settling = new Set<number>();
  /** Acts on a tab that joined or left the group once the user has let go of it. */
  async function settle(tab: number, created: boolean, site: string | null = null) {
    if (settling.has(tab)) return;
    settling.add(tab);
    try {
      for (let tries = 0; tries < 200; tries++) {
        await new Promise((ok) => setTimeout(ok, SETTLE_MS));
        const { groupId } = await chrome.tabs.get(tab);
        const inside = group !== undefined && groupId === group;
        const known = ownerOf(tab) !== undefined;
        if (inside === known) return;
        if (!inside) return await letGo(tab);
        // Chrome puts a tab opened from the group in the group, so only one that was elsewhere before was added by the user.
        if (created) return void (await chrome.tabs.ungroup(tab));
        // Chrome refuses this while a tab is being dragged.
        const dropped = await chrome.tabs.group({ tabIds: [tab], groupId }).then(
          () => true,
          () => false,
        );
        if (dropped) return void (await share(tab, site));
      }
    } finally {
      settling.delete(tab);
    }
  }
  chrome.tabs.onCreated.addListener((t) => {
    void loaded
      .then(async () => {
        if (t.id !== undefined && group !== undefined && t.groupId === group) await settle(t.id, true);
      })
      .catch(() => {});
  });
  chrome.tabs.onUpdated.addListener((tab, change, { url }) => {
    void loaded
      .then(async () => {
        if (change.url && ownerOf(tab) !== undefined) await sites.used(tab, change.url);
        if (change.groupId !== undefined && (change.groupId === group) !== (ownerOf(tab) !== undefined)) await settle(tab, false, sites.site(url));
      })
      .catch(() => {});
  });

  function attach(tab: number): Promise<void> {
    const a = attached.get(tab);
    if (a) return a.ready;
    const target = { tabId: tab };
    const nested = new Set<string>();
    const ready = (async () => {
      // A worker that restarted may still hold the tab from before.
      await chrome.debugger.attach(target, "1.3").catch(async () => {
        await chrome.debugger.detach(target).catch(() => {});
        await chrome.debugger.attach(target, "1.3");
      });
      await chrome.debugger.sendCommand(target, "Page.enable");
      for (const f of (await framesOf(target)).slice(1)) nested.add(f.id);
      await chrome.debugger.sendCommand(target, "Fetch.enable", { patterns: [{ urlPattern: "*", resourceType: "Document", requestStage: "Request" }] });
      // A page in a background tab otherwise ignores clicks and draws nothing.
      await chrome.debugger.sendCommand(target, "Emulation.setFocusEmulationEnabled", { enabled: true });
      for (const [method, params] of setup.get(tab) ?? []) await chrome.debugger.sendCommand(target, method, params);
    })();
    attached.set(tab, { ready, frames: new Set(), nested });
    o.worked();
    ready.then(
      () => showMarks(tab),
      () => ended(tab),
    );
    return ready;
  }

  async function command(r: Extract<UserBrowserRequest, { op: "command" }>): Promise<unknown> {
    const policy = commandPolicy(r.method);
    if (policy === "ignore") return {};
    if (policy === "refuse") throw new Error(`${r.method} is not allowed in the user's browser.`);
    if (ownerOf(r.tab) !== r.task) throw new Error("That tab is not one of this task's.");
    if (r.method === "Page.stopScreencast") setup.get(r.tab)?.delete("Page.startScreencast");
    if (watches(r.method) && r.method !== "Page.startScreencast" && !attached.has(r.tab)) return {};
    if (!allowed((await chrome.tabs.get(r.tab)).url)) {
      if (!watches(r.method)) await letGo(r.tab);
      throw new Error("That tab is on a site that is not allowed, so it was left to the user. Open the page you need.");
    }
    if (r.method === "Page.navigate" && !allowed(String(r.params.url))) throw new Error("The user does not allow that site in their browser. Open it again to ask them.");
    await attach(r.tab);
    if (r.session) {
      const { frames } = attached.get(r.tab)!;
      if (!frames.has(r.session)) throw new Error("Session with given id not found.");
      // A frame keeps its session when it moves to another site.
      const [root] = await framesOf({ tabId: r.tab, sessionId: r.session });
      if (!root || !allowed(root.url)) {
        frames.delete(r.session);
        throw new Error("That frame is on a site that is not allowed.");
      }
    }
    if (!r.session && setsUp(r.method)) {
      let m = setup.get(r.tab);
      if (!m) setup.set(r.tab, (m = new Map()));
      m.set(r.method, r.params);
    }
    const target = { tabId: r.tab, ...(r.session ? { sessionId: r.session } : {}) };
    // A frame from a sibling host can share the page's process, so its session alone does not keep it out.
    if (typeof r.params.frameId === "string" && !allowed((await framesOf(target)).find((f) => f.id === r.params.frameId)?.url ?? "none"))
      throw new Error("That frame is on a site that is not allowed.");
    clearTimeout(idle);
    idle = setTimeout(rest, IDLE_MS);
    const send = () => chrome.debugger.sendCommand(target, r.method, r.params);
    if (r.method === "Page.captureScreenshot") {
      await marks.mark(r.tab, { mark: "hidden", hidden: true });
      return send().finally(() => marks.mark(r.tab, { mark: "hidden", hidden: false }));
    }
    // A frame's own session counts from the frame's corner, so its clicks are not drawn. Not waited for: a move sends many.
    const { type, x, y } = r.params;
    if (r.method === "Input.dispatchMouseEvent" && !r.session && (type === "mouseMoved" || type === "mousePressed"))
      void marks.mark(r.tab, { mark: type === "mousePressed" ? "press" : "move", x: Number(x), y: Number(y) });
    return send();
  }

  const rest = () => void [...attached.keys()].map(detach);

  /** A page's own request for a document: its frames load as they would for the user, but the page itself may not leave the allowed sites. */
  async function paused(source: chrome.debugger.DebuggerSession, p: { requestId: string; frameId: string; request: { url: string } }) {
    const task = ownerOf(source.tabId!);
    const go = () => chrome.debugger.sendCommand(source, "Fetch.continueRequest", { requestId: p.requestId });
    // Asking the page here would hang: it answers nothing while its navigation is held.
    if (!task || allowed(p.request.url) || attached.get(source.tabId!)?.nested.has(p.frameId)) return go();
    await chrome.debugger.sendCommand(source, "Fetch.failRequest", { requestId: p.requestId, errorReason: "Aborted" });
    o.tell({ event: "held", task, url: p.request.url });
  }
  chrome.debugger.onEvent.addListener((source, method, params) => {
    const tab = source.tabId;
    const a = tab === undefined ? undefined : attached.get(tab);
    const task = tab === undefined ? undefined : ownerOf(tab);
    if (tab === undefined || !a || !task) return;
    if (method === "Fetch.requestPaused") return void paused(source, params as Parameters<typeof paused>[1]).catch(() => {});
    if (method === "Page.domContentEventFired" && !source.sessionId) showMarks(tab);
    if (method === "Page.frameAttached") a.nested.add((params as { frameId: string }).frameId);
    if (method === "Target.attachedToTarget") {
      const p = params as { sessionId: string; targetInfo: { type: string; url: string } };
      // Another site's frame stays out of what Cortex reads, but it must still run.
      if (p.targetInfo.type !== "iframe" || !sites.allows(p.targetInfo.url))
        return void chrome.debugger.sendCommand({ tabId: tab, sessionId: p.sessionId }, "Runtime.runIfWaitingForDebugger").catch(() => {});
      a.frames.add(p.sessionId);
    }
    if (method === "Target.detachedFromTarget") a.frames.delete((params as { sessionId: string }).sessionId);
    if (method === "Page.frameNavigated" && source.sessionId) {
      const { frame } = params as { frame: { url: string; parentId?: string } };
      if (!frame.parentId && !allowed(frame.url)) a.frames.delete(source.sessionId);
    }
    if ((source.sessionId && !a.frames.has(source.sessionId)) || !eventPassed(method)) return;
    const pass = () => o.tell({ event: "devtools", task, tab, ...(source.sessionId ? { session: source.sessionId } : {}), method, params });
    if (method !== "Page.screencastFrame") return pass();
    // A picture has no address of its own to check.
    void chrome.tabs.get(tab).then(
      (t) => allowed(t.url) && pass(),
      () => {},
    );
  });

  chrome.debugger.onDetach.addListener((source, reason) => {
    if (source.tabId === undefined) return;
    ended(source.tabId);
    if (reason === "canceled_by_user") o.off();
  });
  chrome.tabs.onRemoved.addListener((tab) => void loaded.then(() => letGo(tab)));
  chrome.webNavigation.onCreatedNavigationTarget.addListener(({ sourceTabId, tabId, url }) => {
    void (async () => {
      await loaded;
      const task = ownerOf(sourceTabId);
      if (task === undefined) return;
      const working = attached.has(sourceTabId);
      if (!allowed(url)) {
        // Opened by the user, who has the page for now.
        if (!working) return void (await chrome.tabs.ungroup(tabId));
        await chrome.tabs.remove(tabId).catch(() => {});
        return o.tell({ event: "held", task, url });
      }
      await adopt(task, tabId);
      if (working) await attach(tabId);
      o.tell({ event: "opened", task, tab: shown(await chrome.tabs.get(tabId)) });
    })().catch(() => {});
  });

  async function release(task: string) {
    for (const tab of [...(tasks[task] ?? [])]) await letGo(tab);
    delete tasks[task];
    await save();
  }

  /** All but `loaded` need it first. */
  return {
    loaded,
    rest,
    /** Leaves every tab to the user, once there is no Cortex to work for. */
    releaseAll: async () => {
      for (const task of Object.keys(tasks)) await release(task);
    },
    working: () => attached.size > 0,
    count: () => Object.values(tasks).flat().length,
    share,
    letGo,
    has: (tab: number) => ownerOf(tab) !== undefined,
    /** Leaves the user every tab on a site they removed. */
    async leave(site: string) {
      for (const tab of Object.values(tasks).flat()) if (sites.site((await chrome.tabs.get(tab).catch(() => null))?.url) === site) await letGo(tab);
    },
    clean,

    async handle(r: Exclude<UserBrowserRequest, { op: "asks" }>): Promise<unknown> {
      // A tab the user added can only be listed until a task takes it.
      if ("task" in r && r.task === ADDED && r.op !== "tabs") throw new Error("No task was named.");
      switch (r.op) {
        case "keep":
          for (const task of Object.keys(tasks)) if (task !== ADDED && !r.tasks.includes(task)) await release(task);
          // Chrome sends no more pictures while one that was lost with the connection is not acknowledged.
          for (const tab of attached.keys()) {
            const watched = setup.get(tab)?.get("Page.startScreencast");
            if (!watched) continue;
            await chrome.debugger.sendCommand({ tabId: tab }, "Page.stopScreencast").catch(() => {});
            await chrome.debugger.sendCommand({ tabId: tab }, "Page.startScreencast", watched).catch(() => {});
          }
          return null;
        case "rest":
          await Promise.all((tasks[r.task] ?? []).filter((t) => attached.has(t)).map(detach));
          return null;
        case "tabs":
          return (await Promise.all((tasks[r.task] ?? []).map((t) => chrome.tabs.get(t).catch(() => null)))).filter((t) => t !== null && (r.task !== ADDED || allowed(t.url))).map((t) => shown(t!));
        case "take": {
          if (ownerOf(r.tab) !== ADDED || !allowed((await chrome.tabs.get(r.tab)).url)) throw new Error("That tab is no longer there. List the tabs again.");
          tasks[ADDED] = tasks[ADDED]!.filter((t) => t !== r.tab);
          (tasks[r.task] ??= []).push(r.tab);
          taken.push(r.tab);
          await save();
          const tab = shown(await chrome.tabs.get(r.tab));
          o.tell({ event: "opened", task: r.task, tab });
          return tab;
        }
        case "newTab": {
          // With every window closed, Chrome has nowhere to put a tab.
          const last = await chrome.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null);
          const tab = last ? await chrome.tabs.create({ windowId: last.id, url: "about:blank", active: false }) : (await chrome.windows.create({ url: "about:blank", focused: false }))?.tabs?.[0];
          if (tab?.id === undefined) throw new Error("Chrome did not open a tab.");
          await adopt(r.task, tab.id);
          return shown(tab);
        }
        case "closeTab":
          if (ownerOf(r.tab) === r.task) await (taken.includes(r.tab) ? letGo(r.tab) : chrome.tabs.remove(r.tab));
          return null;
        case "command":
          return command(r);
        case "release":
          await release(r.task);
          return null;
      }
    },
  };
}
