// The service worker: joins the connection to the tabs, keeps the script in Cortex's own tabs, and answers the popup.
import { CONNECT_PAGE, createTurns, type UserBrowserRequest } from "@cortex/shared";
import { createLink } from "./link.ts";
import { createSites } from "./sites.ts";
import { local, pagesOf, type Cortex, type PopupReply, type PopupRequest, type PopupState } from "./state.ts";
import { createTabs } from "./tabs.ts";

const SCRIPT = { id: "link", js: ["page.js"] };

// A task that waited opens its page at once, so a site still unused after this ends.
const UNUSED_MS = 60_000;

let off = false;
let asks: string[] = [];
const sites = createSites();
// Its scripts in pages have no use for what is stored.
void chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
const waiting = () => (link.status() !== "online" ? [] : asks.filter(sites.open));

const changed = () => {
  void chrome.action.setBadgeText({ text: off ? "Off" : link.status() === "outdated" ? "!" : waiting().length ? String(waiting().length) : "" });
  // Nobody listens while the popup is closed.
  void chrome.runtime.sendMessage({ changed: true }).catch(() => {});
};
const read = Promise.all([local.get().then((s) => (off = !!s.off)), sites.load()]);
const tabs = createTabs({ sites, ready: read, off: () => void setOff(true), changed: () => sitesChanged(), worked: changed, tell: (e) => link.event(e) });
const { loaded } = tabs;
const link = createLink({
  // Asked before anything else, so the rest finds all of it loaded.
  cortex: async () => (await loaded, off ? undefined : (await local.get()).cortex),
  label,
  handle: async (body) => {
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
    tell();
  },
  removed: () => void inTurn(forget),
  changed,
});

/** Shows the popup's question by itself to a user who is looking at Cortex here. Anywhere else it waits behind the icon. */
async function ask() {
  const { cortex } = await local.get();
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (cortex && tab?.url && new URL(tab.url).origin === cortex.url) await openPopup(tab.windowId);
}
const openPopup = (windowId: number) => chrome.action.openPopup({ windowId }).catch(() => {});

/** A page that offers to connect this browser came up: the popup asks. Any site can look like one, so nothing connects without the user. */
async function offered(tab: chrome.tabs.Tab | null) {
  if (!tab?.active || !tab.url) return;
  const { origin, searchParams } = new URL(tab.url);
  const { cortex } = await local.get();
  if (cortex?.url === origin && !searchParams.has("again")) return;
  // Refused for an address that is not encrypted.
  if (await chrome.permissions.contains({ origins: pagesOf(origin) })) await openPopup(tab.windowId);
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

// Connecting and forgetting change the same things.
const inTurn = createTurns(loaded);

/** Puts the script in every tab of the Cortex, open now or later. */
async function join({ url }: Cortex) {
  await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT.id] }).catch(() => {});
  await chrome.scripting.registerContentScripts([{ ...SCRIPT, matches: pagesOf(url), runAt: "document_start" }]);
  for (const t of await chrome.tabs.query({ url: pagesOf(url) })) if (t.id !== undefined) await chrome.scripting.executeScript({ target: { tabId: t.id }, files: SCRIPT.js }).catch(() => {});
}

/** Leaves Cortex. Its sites were allowed for it alone, so the next one starts with none. */
async function forget() {
  link.stop();
  await tabs.releaseAll();
  await local.forget();
  await sites.load();
  asks = [];
  await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT.id] }).catch(() => {});
  await sites.clear();
  changed();
}

async function connect(to: Cortex) {
  const { cortex } = await local.get();
  // The same Cortex under another of its connections keeps the sites.
  if (cortex?.url === to.url) link.stop();
  else if (cortex) await forget();
  await local.set({ cortex: to });
  await sites.load();
  await setOff(false);
}

async function state(tab?: number): Promise<PopupState> {
  await loaded;
  const { cortex } = await local.get();
  const site = tab === undefined ? null : sites.site((await chrome.tabs.get(tab).catch(() => null))?.url);
  return {
    url: cortex?.url ?? null,
    connection: cortex?.connection ?? null,
    status: link.status(),
    off,
    tabs: tabs.count(),
    working: tabs.working(),
    always: sites.always(),
    now: sites.now(),
    asks: waiting(),
    share: tab !== undefined && site && !tabs.has(tab) ? site : null,
    shared: tab !== undefined && tabs.has(tab),
  };
}

async function act(r: PopupRequest) {
  switch (r.ask) {
    case "connect":
      return connect(r.cortex);
    case "switch":
      return setOff(r.off);
    case "share":
      if (!(await tabs.share(r.tab, r.site))) throw new Error("The tab moved to another site. Open this popup again.");
      return;
    case "unshare":
      return tabs.letGo(r.tab);
    case "allow":
      await sites.allow(r.site, r.length);
      setTimeout(() => void sites.unused(r.site).then(sitesChanged), UNUSED_MS);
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

const watched = { url: [{ pathEquals: CONNECT_PAGE.path, queryContains: CONNECT_PAGE.query }] };
for (const event of [chrome.webNavigation.onCompleted, chrome.webNavigation.onHistoryStateUpdated])
  event.addListener(({ tabId, frameId }) => void (frameId === 0 && chrome.tabs.get(tabId).then(offered, () => {})), watched);

// Chrome drops the script when the extension is updated or reloaded.
chrome.runtime.onInstalled.addListener(
  () =>
    void inTurn(async () => {
      const { cortex } = await local.get();
      await tabs.clean();
      if (cortex) return join(cortex);
      // Just installed, from chrome://extensions: back to the page that asked for it.
      const [page] = await chrome.tabs.query({ url: `*://*${CONNECT_PAGE.path}?*${CONNECT_PAGE.query}*` });
      if (page?.id !== undefined) await offered((await chrome.tabs.update(page.id, { active: true })) ?? null);
    }),
);
chrome.runtime.onStartup.addListener(() => void inTurn(tabs.clean));
