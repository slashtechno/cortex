// The tabs Cortex works in: it opens them itself, in one tab group, and touches no other. Each command is checked against its task's sites, and a page may not leave for another.
import { siteOf, STOPPED, type UserBrowserEvent, type UserBrowserRequest, type UserTab } from "@cortex/shared";
import { commandPolicy, eventPassed, setsUp } from "./policy.ts";
import { session, type Tasks } from "./state.ts";

// Chrome's bar shows in every window while a debugger is attached, so it is let go soon after the last step.
const IDLE_MS = 30_000;

type Frame = { frame: { id: string; url: string }; childFrames?: Frame[] };
const flat = (f: Frame): Frame[] => [f, ...(f.childFrames ?? []).flatMap(flat)];

async function framesOf(target: chrome.debugger.DebuggerSession): Promise<Frame["frame"][]> {
  return flat(((await chrome.debugger.sendCommand(target, "Page.getFrameTree")) as { frameTree: Frame }).frameTree).map((f) => f.frame);
}

/** `frames`: sessions of allowed frames in other processes. `nested`: every frame that another holds; one not listed counts as the page itself. */
type Attached = { ready: Promise<void>; frames: Set<string>; nested: Set<string> };

export function createTabs(o: { stopped: () => boolean; stop: () => void; tell: (e: UserBrowserEvent) => void }) {
  let tasks: Tasks = {};
  let group: number | undefined;
  const loaded = session.get().then((s) => ((tasks = s.tasks ?? {}), (group = s.group)));
  const attached = new Map<number, Attached>();
  const setup = new Map<number, Map<string, Record<string, unknown>>>();
  let idle: ReturnType<typeof setTimeout> | undefined;

  const save = () => session.set({ tasks, ...(group === undefined ? {} : { group }) });
  const ownerOf = (tab: number) => Object.keys(tasks).find((t) => tasks[t]!.tabs.includes(tab));
  const allowed = (task: string, url: string | undefined) => !url || url === "about:blank" || (tasks[task]?.sites.includes(siteOf(url) ?? "") ?? false);
  const shown = (t: chrome.tabs.Tab): UserTab => ({ tab: t.id!, url: t.url || "about:blank", title: t.title ?? "" });

  function drop(tab: number) {
    attached.delete(tab);
    setup.delete(tab);
  }
  const detach = (tab: number) => (attached.delete(tab), chrome.debugger.detach({ tabId: tab }).catch(() => {}));

  /** The tab is no longer Cortex's; it stays open for the user. */
  async function letGo(tab: number) {
    const task = ownerOf(tab);
    if (!task) return;
    tasks[task]!.tabs = tasks[task]!.tabs.filter((t) => t !== tab);
    if (attached.has(tab)) await detach(tab);
    drop(tab);
    await save();
    o.tell({ event: "closed", task, tab });
  }

  async function adopt(task: string, tab: number) {
    (tasks[task] ??= { sites: [], tabs: [] }).tabs.push(tab);
    // The group may have been closed with its last tab.
    group = await chrome.tabs.group({ tabIds: [tab], ...(group === undefined ? {} : { groupId: group }) }).catch(() => chrome.tabs.group({ tabIds: [tab] }));
    await chrome.tabGroups.update(group, { title: "Cortex", color: "grey" }).catch(() => {});
    await save();
  }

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
    ready.catch(() => attached.delete(tab));
    return ready;
  }

  async function command(r: Extract<UserBrowserRequest, { op: "command" }>): Promise<unknown> {
    const policy = commandPolicy(r.method);
    if (policy === "ignore") return {};
    if (policy === "refuse") throw new Error(`${r.method} is not allowed in the user's browser.`);
    if (ownerOf(r.tab) !== r.task) throw new Error("That tab is not one of this task's.");
    if (!allowed(r.task, (await chrome.tabs.get(r.tab)).url)) {
      await letGo(r.tab);
      throw new Error("That tab is on a site that is not allowed, so it was left to the user. Open the page you need.");
    }
    if (r.method === "Page.navigate" && !allowed(r.task, String(r.params.url))) throw new Error("That site is not allowed.");
    await attach(r.tab);
    if (r.session) {
      const { frames } = attached.get(r.tab)!;
      if (!frames.has(r.session)) throw new Error("Session with given id not found.");
      // A frame keeps its session when it moves to another site.
      const [root] = await framesOf({ tabId: r.tab, sessionId: r.session });
      if (!root || !allowed(r.task, root.url)) {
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
    if (typeof r.params.frameId === "string" && !allowed(r.task, (await framesOf(target)).find((f) => f.id === r.params.frameId)?.url ?? "none"))
      throw new Error("That frame is on a site that is not allowed.");
    clearTimeout(idle);
    idle = setTimeout(rest, IDLE_MS);
    return chrome.debugger.sendCommand(target, r.method, r.params);
  }

  const rest = () => void [...attached.keys()].map(detach);

  /** A page's own request for a document: its frames load as they would for the user, but the page itself may not leave the task's sites. */
  async function paused(source: chrome.debugger.DebuggerSession, p: { requestId: string; frameId: string; request: { url: string } }) {
    const task = ownerOf(source.tabId!);
    const go = () => chrome.debugger.sendCommand(source, "Fetch.continueRequest", { requestId: p.requestId });
    // Asking the page here would hang: it answers nothing while its navigation is held.
    if (!task || allowed(task, p.request.url) || attached.get(source.tabId!)?.nested.has(p.frameId)) return go();
    await chrome.debugger.sendCommand(source, "Fetch.failRequest", { requestId: p.requestId, errorReason: "Aborted" });
    o.tell({ event: "held", task, url: p.request.url });
  }
  chrome.debugger.onEvent.addListener((source, method, params) => {
    const tab = source.tabId;
    const a = tab === undefined ? undefined : attached.get(tab);
    const task = tab === undefined ? undefined : ownerOf(tab);
    if (tab === undefined || !a || !task) return;
    if (method === "Fetch.requestPaused") return void paused(source, params as Parameters<typeof paused>[1]).catch(() => {});
    if (method === "Page.frameAttached") a.nested.add((params as { frameId: string }).frameId);
    if (method === "Target.attachedToTarget") {
      const p = params as { sessionId: string; targetInfo: { type: string; url: string } };
      // Another site's frame stays out of what Cortex reads, but it must still run.
      if (p.targetInfo.type !== "iframe" || !tasks[task]!.sites.includes(siteOf(p.targetInfo.url) ?? ""))
        return void chrome.debugger.sendCommand({ tabId: tab, sessionId: p.sessionId }, "Runtime.runIfWaitingForDebugger").catch(() => {});
      a.frames.add(p.sessionId);
    }
    if (method === "Target.detachedFromTarget") a.frames.delete((params as { sessionId: string }).sessionId);
    if (method === "Page.frameNavigated" && source.sessionId) {
      const { frame } = params as { frame: { url: string; parentId?: string } };
      if (!frame.parentId && !allowed(task, frame.url)) a.frames.delete(source.sessionId);
    }
    if ((source.sessionId && !a.frames.has(source.sessionId)) || !eventPassed(method)) return;
    o.tell({ event: "devtools", task, tab, ...(source.sessionId ? { session: source.sessionId } : {}), method, params });
  });

  chrome.debugger.onDetach.addListener((source, reason) => {
    if (source.tabId === undefined) return;
    attached.delete(source.tabId);
    if (reason === "canceled_by_user") o.stop();
  });
  chrome.tabs.onRemoved.addListener((tab) => void loaded.then(() => (drop(tab), letGo(tab))));
  chrome.webNavigation.onCreatedNavigationTarget.addListener(({ sourceTabId, tabId, url }) => {
    const task = ownerOf(sourceTabId);
    if (!task) return;
    void (async () => {
      if (!allowed(task, url)) {
        await chrome.tabs.remove(tabId).catch(() => {});
        return o.tell({ event: "held", task, url });
      }
      await adopt(task, tabId);
      await attach(tabId);
      o.tell({ event: "opened", task, tab: shown(await chrome.tabs.get(tabId)) });
    })().catch(() => {});
  });

  async function release(task: string) {
    for (const tab of [...(tasks[task]?.tabs ?? [])]) await letGo(tab);
    delete tasks[task];
    await save();
  }

  return {
    rest,
    /** Leaves every tab to the user, once there is no Cortex to work for. */
    releaseAll: async () => {
      await loaded;
      for (const task of Object.keys(tasks)) await release(task);
    },
    summary: async () => {
      await loaded;
      const all = Object.values(tasks);
      return { sites: [...new Set(all.flatMap((t) => (t.tabs.length ? t.sites : [])))].sort(), tabs: all.reduce((n, t) => n + t.tabs.length, 0) };
    },

    async handle(r: UserBrowserRequest): Promise<unknown> {
      await loaded;
      // Giving tabs back is no work, so it is done even while stopped.
      if (o.stopped() && r.op !== "keep" && r.op !== "release" && r.op !== "rest") throw new Error(STOPPED);
      switch (r.op) {
        case "keep":
          for (const task of Object.keys(tasks)) if (!r.tasks.includes(task)) await release(task);
          return null;
        case "rest":
          await Promise.all((tasks[r.task]?.tabs ?? []).filter((t) => attached.has(t)).map(detach));
          return null;
        case "sites": {
          const t = (tasks[r.task] ??= { sites: [], tabs: [] });
          t.sites = r.sites;
          await save();
          for (const tab of [...t.tabs]) if (!allowed(r.task, (await chrome.tabs.get(tab).catch(() => null))?.url)) await letGo(tab);
          return null;
        }
        case "tabs":
          return (await Promise.all((tasks[r.task]?.tabs ?? []).map((t) => chrome.tabs.get(t).catch(() => null)))).filter((t) => t !== null).map(shown);
        case "newTab": {
          // With every window closed, Chrome has nowhere to put a tab.
          const last = await chrome.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null);
          const tab = last ? await chrome.tabs.create({ windowId: last.id, url: "about:blank", active: false }) : (await chrome.windows.create({ url: "about:blank", focused: false }))?.tabs?.[0];
          if (tab?.id === undefined) throw new Error("Chrome did not open a tab.");
          await adopt(r.task, tab.id);
          return shown(tab);
        }
        case "closeTab":
          if (ownerOf(r.tab) === r.task) await chrome.tabs.remove(r.tab);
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
