// The service worker: joins the connection to the tabs, and answers the popup.
import type { UserBrowserRequest } from "@cortex/shared";
import { createLink, pair } from "./link.ts";
import { local, type PopupReply, type PopupRequest, type PopupState } from "./state.ts";
import { createTabs } from "./tabs.ts";

// Chrome's shortest alarm; it wakes a worker that was stopped, and one that slept with the laptop.
const WAKE = { periodInMinutes: 0.5 };

let stopped = false;
const loaded = local.get().then((s) => (stopped = !!s.stopped));

const changed = () => {
  if (link.status() === "unknown") void tabs.releaseAll();
  void chrome.action.setBadgeText({ text: stopped ? "II" : link.status() === "online" ? "" : "!" });
  // Nobody listens while the popup is closed.
  void chrome.runtime.sendMessage({ changed: true }).catch(() => {});
};
const tabs = createTabs({ stopped: () => stopped, stop: () => void setStopped(true), tell: (e) => link.event(e) });
const link = createLink({
  handle: async (body) => (await loaded, tabs.handle(body as UserBrowserRequest)),
  ready: () => void loaded.then(() => link.event({ event: "stopped", stopped })),
  changed,
});

async function setStopped(on: boolean) {
  stopped = on;
  if (on) tabs.rest();
  await local.set({ stopped: on });
  link.event({ event: "stopped", stopped: on });
  changed();
}

function label(): string {
  // Chromium only, so TypeScript's DOM types leave it out.
  const ua = (navigator as Navigator & { userAgentData?: { brands: { brand: string }[]; platform: string } }).userAgentData;
  const brand = ua?.brands.find((b) => !/not.?a.?brand|^chromium$/i.test(b.brand))?.brand ?? "Chromium";
  return ua?.platform ? `${brand} on ${ua.platform}` : brand;
}

async function state(): Promise<PopupState> {
  await loaded;
  const { pairing } = await local.get();
  return { host: pairing ? new URL(pairing.url).host : null, url: pairing?.url ?? null, status: link.status(), stopped, ...(await tabs.summary()) };
}

async function answer(r: PopupRequest): Promise<PopupReply> {
  if (r.ask === "pair") {
    const pairing = await pair(r.url, r.code, label());
    await tabs.releaseAll();
    await local.set({ pairing });
    await setStopped(false);
    link.restart();
  }
  if (r.ask === "stop") await setStopped(r.stopped);
  if (r.ask === "forget") {
    await tabs.releaseAll();
    await local.forget();
    link.restart();
  }
  return state();
}

chrome.runtime.onMessage.addListener((m: PopupRequest, sender, reply: (r: PopupReply) => void) => {
  // Only this extension's own page: code it runs in a site's page has the same id.
  if (!sender.url?.startsWith(chrome.runtime.getURL("popup.html")) || !m.ask) return;
  answer(m).then(reply, (e) => reply({ error: e instanceof Error ? e.message : String(e) }));
  return true;
});

chrome.alarms.onAlarm.addListener(() => void link.connect());
chrome.runtime.onStartup.addListener(() => void link.connect());
void chrome.alarms.create("connect", WAKE);
void link.connect();
