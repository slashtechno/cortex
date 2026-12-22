// The service worker: joins the connection to the tabs, keeps the script in Cortex's own tabs, and answers the popup.
import type { UserBrowserRequest } from "@cortex/shared";
import { createLink } from "./link.ts";
import { createSites } from "./sites.ts";
import { local, originsOf, session, type Cortex, type PopupReply, type PopupRequest, type PopupState } from "./state.ts";
import { createTabs } from "./tabs.ts";

const SCRIPT = { id: "link", js: ["page.js"] };

// A task that waited opens its page at once, so a site still unused after this ends.
const UNUSED_MS = 60_000;

let off = false;
let asks: string[] = [];
const sites = createSites();
// Its scripts in pages have no use for what is stored.
void chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
const loaded = Promise.all([local.get().then((s) => (off = !!s.off)), sites.load()]);
const waiting = () => (link.status() !== "online" ? [] : asks.filter(sites.open));

const changed = () => {
  void chrome.action.setBadgeText({ text: off ? "Off" : link.status() === "outdated" ? "!" : waiting().length ? String(waiting().length) : "" });
  // Nobody listens while the popup is closed.
  void chrome.runtime.sendMessage({ changed: true }).catch(() => {});
};
const tabs = createTabs({ sites, ready: loaded, off: () => void setOff(true), changed: () => sitesChanged(), tell: (e) => link.event(e) });
const link = createLink({
  cortex: async () => (await loaded, off ? undefined : (await local.get()).cortex),
  label,
  handle: async (body) => {
    await loaded;
    const r = body as UserBrowserRequest;
    if (r.op !== "asks") return tabs.handle(r);
    const before = waiting();
    asks = r.sites;
    changed();
    if (waiting().some((s) => !before.includes(s))) await ask();
  },
  accepted: async (connection) => {
    const { cortex } = await local.get();
    if (cortex) await local.set({ cortex: { ...cortex, connection } });
    await loaded;
    tell();
  },
  removed: () => void inTurn(forget),
  changed,
});

/** Shows the question by itself to a user who is looking at Cortex here. Anywhere else it waits behind the icon. */
async function ask() {
  const { cortex } = await local.get();
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (cortex && tab?.url && new URL(tab.url).origin === cortex.url) await chrome.action.openPopup({ windowId: tab.windowId }).catch(() => {});
}

const tell = () => link.event({ event: "sites", always: sites.always(), now: sites.now() });

/** What Cortex may use changed. */
function sitesChanged() {
  tell();
  changed();
}

/** Off ends the connection here, so Cortex finds the browser offline and its tasks wait. */
async function setOff(on: boolean) {
  off = on;
  await local.set({ off });
  if (off) {
    tabs.rest();
    link.stop();
  } else {
    const { cortex } = await local.get();
    if (cortex) await join(cortex);
  }
  changed();
}

function label(): string {
  // Chromium only, so TypeScript's DOM types leave it out.
  const ua = (navigator as Navigator & { userAgentData?: { brands: { brand: string }[]; platform: string } }).userAgentData;
  const brand = ua?.brands.find((b) => !/not.?a.?brand|^chromium$/i.test(b.brand))?.brand ?? "Chromium";
  return ua?.platform ? `${brand} on ${ua.platform}` : brand;
}

// Connecting and forgetting change the same things, and Chrome may report a permission while the popup asks.
let last: Promise<unknown> = Promise.resolve();
const inTurn = (work: () => Promise<void>) => {
  const turn = last.then(work);
  last = turn.catch(() => {});
  return turn;
};

/** Puts the script in every tab of the Cortex, open now or later. */
async function join({ url }: Cortex) {
  await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT.id] }).catch(() => {});
  await chrome.scripting.registerContentScripts([{ ...SCRIPT, matches: originsOf(url).origins, runAt: "document_start" }]);
  for (const t of await chrome.tabs.query({}))
    if (t.id !== undefined && t.url && URL.canParse(t.url) && new URL(t.url).origin === url) await chrome.scripting.executeScript({ target: { tabId: t.id }, files: SCRIPT.js }).catch(() => {});
}

/** Leaves Cortex. Its sites were allowed for it alone, so the next one starts with none. */
async function forget() {
  const { cortex } = await local.get();
  link.stop();
  await tabs.releaseAll();
  await local.forget();
  await sites.load();
  asks = [];
  await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT.id] }).catch(() => {});
  await sites.clear();
  if (cortex) await chrome.permissions.remove(originsOf(cortex.url)).catch(() => {});
  changed();
}

/** Connects to the Cortex the popup asked for, once Chrome allows its address. */
async function connect() {
  const { asked } = await session.get();
  if (!asked || !(await chrome.permissions.contains(originsOf(asked.url)))) return;
  await session.answered();
  const { cortex } = await local.get();
  // The same Cortex under another of its connections keeps the sites.
  if (cortex?.url === asked.url) link.stop();
  else if (cortex) await forget();
  await local.set({ cortex: asked });
  await sites.load();
  await setOff(false);
}

async function state(tab?: number): Promise<PopupState> {
  await loaded;
  const { cortex } = await local.get();
  const site = tab === undefined ? null : sites.site((await chrome.tabs.get(tab).catch(() => null))?.url);
  return {
    host: cortex ? new URL(cortex.url).host : null,
    url: cortex?.url ?? null,
    connection: cortex?.connection ?? null,
    status: link.status(),
    off,
    tabs: await tabs.count(),
    always: sites.always(),
    now: sites.now(),
    asks: waiting(),
    front: tab !== undefined && site ? { site, shared: tabs.has(tab) } : null,
  };
}

async function act(r: PopupRequest) {
  await loaded;
  switch (r.ask) {
    case "connect":
      return connect();
    case "switch":
      return setOff(r.off);
    case "share":
      if (!(await tabs.share(r.tab, r.site))) throw new Error("The tab moved to another site. Open this popup again.");
      return;
    case "unshare":
      return tabs.unshare(r.tab);
    case "allow":
      await sites.allow(r.site, r.length);
      setTimeout(() => void sites.unused().then(sitesChanged), UNUSED_MS);
      return sitesChanged();
    case "remove":
      await sites.remove(r.site);
      await tabs.leave(r.site);
      return sitesChanged();
  }
}

async function answer(r: PopupRequest): Promise<PopupReply> {
  if (r.ask === "state") return state(r.tab);
  await inTurn(() => act(r));
  return state();
}

chrome.runtime.onMessage.addListener((m: PopupRequest, sender, reply: (r: PopupReply) => void) => {
  // Only this extension's own page: code it runs in a site's page has the same id.
  if (!sender.url?.startsWith(chrome.runtime.getURL("popup.html")) || !m.ask) return;
  answer(m).then(reply, (e) => reply({ error: e instanceof Error ? e.message : String(e) }));
  return true;
});

// Chrome's question closes the popup, so the answer is acted on here.
chrome.permissions.onAdded.addListener(() => void inTurn(connect));
// The user can also take the permission back in Chrome's own settings.
chrome.permissions.onRemoved.addListener(
  () =>
    void inTurn(async () => {
      const { cortex } = await local.get();
      if (cortex && !(await chrome.permissions.contains(originsOf(cortex.url)))) await forget();
    }),
);
// Chrome drops the script when the extension is updated or reloaded.
chrome.runtime.onInstalled.addListener(
  () =>
    void inTurn(async () => {
      const { cortex } = await local.get();
      await tabs.clean();
      if (cortex) await join(cortex);
    }),
);
chrome.runtime.onStartup.addListener(() => void inTurn(tabs.clean));
