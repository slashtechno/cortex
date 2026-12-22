// The service worker: joins the connection to the tabs, keeps the script in Cortex's own tabs, and answers the popup.
import type { UserBrowserRequest } from "@cortex/shared";
import { createLink } from "./link.ts";
import { createSites } from "./sites.ts";
import { local, originsOf, session, type Cortex, type PopupReply, type PopupRequest, type PopupState } from "./state.ts";
import { createTabs } from "./tabs.ts";

const SCRIPT = { id: "link", js: ["page.js"] };

let stopped = false;
let asks: string[] = [];
const sites = createSites();
// Its scripts in pages have no use for what is stored.
void chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
const loaded = Promise.all([local.get().then((s) => (stopped = !!s.stopped)), sites.load()]);
const waiting = () => (stopped || link.status() !== "online" ? [] : asks.filter(sites.open));

const changed = () => {
  void chrome.action.setBadgeText({ text: stopped ? "II" : link.status() === "outdated" ? "!" : waiting().length ? String(waiting().length) : "" });
  // Nobody listens while the popup is closed.
  void chrome.runtime.sendMessage({ changed: true }).catch(() => {});
};
const tabs = createTabs({ allows: sites.allows, stopped: () => stopped, stop: () => void setStopped(true), tell: (e) => link.event(e) });
const link = createLink({
  cortex: async () => (await local.get()).cortex,
  label,
  handle: async (body) => {
    await loaded;
    const r = body as UserBrowserRequest;
    if (r.op !== "asks") return tabs.handle(r);
    asks = r.sites;
    changed();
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

const tell = () => link.event({ event: "state", stopped, sites: sites.list() });

/** The user allowed a site or took one back. */
async function sitesChanged() {
  await tabs.recheck();
  tell();
  changed();
}

async function setStopped(on: boolean) {
  stopped = on;
  if (on) tabs.rest();
  await local.set({ stopped: on });
  tell();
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
  await setStopped(false);
  await join(asked);
}

async function state(front?: string): Promise<PopupState> {
  await loaded;
  const { cortex } = await local.get();
  return {
    host: cortex ? new URL(cortex.url).host : null,
    url: cortex?.url ?? null,
    connection: cortex?.connection ?? null,
    status: link.status(),
    stopped,
    tabs: await tabs.count(),
    sites: sites.list(),
    asks: waiting(),
    offer: front && sites.open(front) ? front : null,
  };
}

async function answer(r: PopupRequest): Promise<PopupReply> {
  if (r.ask === "connect") await inTurn(connect);
  if (r.ask === "allow" || r.ask === "remove")
    await inTurn(async () => {
      await loaded;
      await sites[r.ask](r.site);
      await sitesChanged();
    });
  if (r.ask === "stop") await setStopped(r.stopped);
  if (r.ask === "forget") await inTurn(forget);
  return state(r.ask === "state" ? r.front : undefined);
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
      if (cortex) await join(cortex);
    }),
);
