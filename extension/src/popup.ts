// The popup: pairs from a Cortex page, shows what Cortex is using, and stops it.
import { PAIR_ATTRIBUTE } from "@cortex/shared";
import type { PopupReply, PopupRequest, PopupState } from "./state.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ask = (m: PopupRequest) => chrome.runtime.sendMessage<PopupRequest, PopupReply>(m);

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The code on the page in front, if it is a Cortex page offering one. The address comes from the tab, never from the page. */
async function offer(): Promise<{ url: URL; code: string } | null> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined || !tab.url?.startsWith("http")) return null;
  const read = (attribute: string) => document.querySelector(`[${attribute}]`)?.getAttribute(attribute) ?? null;
  const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: read, args: [PAIR_ATTRIBUTE] }).catch(() => []);
  return r?.result ? { url: new URL(tab.url), code: r.result } : null;
}

const STATUS = {
  online: "Connected",
  offline: "Cannot reach Cortex. Trying again.",
  unknown: "Cortex no longer knows this browser. Connect it again.",
  outdated: "This extension is out of date. Download it again from Cortex.",
};

function button(text: string, look: "primary" | "quiet", act: () => Promise<unknown>) {
  const b = document.createElement("button");
  b.textContent = text;
  b.className = look;
  b.onclick = async () => {
    for (const x of document.querySelectorAll("button")) x.disabled = true;
    try {
      await act();
    } catch (e) {
      $("error").textContent = e instanceof Error ? e.message : String(e);
      for (const x of document.querySelectorAll("button")) x.disabled = false;
    }
  };
  return b;
}
const act = async (m: PopupRequest) => {
  const r = await ask(m);
  if ("error" in r) throw new Error(r.error);
  await show(r);
};

let found: Awaited<ReturnType<typeof offer>> = null;

async function show(s: PopupState) {
  $("error").textContent = "";
  $("sites").replaceChildren();
  $("sites-title").hidden = true;
  const actions = $("actions");
  const paired = s.host !== null && s.status !== "unknown";
  if (found && !(paired && s.url === found.url.origin)) {
    const { url, code } = found;
    if (url.protocol === "http:" && !LOOPBACK.has(url.hostname)) {
      $("title").textContent = "This address is not encrypted";
      $("detail").textContent = "Open Cortex over HTTPS, such as its Tailscale address, and connect from there.";
      return actions.replaceChildren();
    }
    $("title").textContent = `Connect to ${url.host}?`;
    $("detail").textContent = `This Cortex can then ask you to use sites in this browser.${paired ? ` It replaces ${s.host}.` : ""}`;
    return actions.replaceChildren(button("Connect", "primary", () => act({ ask: "pair", url: url.origin, code })));
  }
  if (!paired) {
    $("title").textContent = s.host ? STATUS.unknown : "Not connected";
    $("detail").textContent = "In Cortex, open Settings, Connections, add Your browser, then click this icon on that page.";
    return actions.replaceChildren();
  }
  $("title").textContent = s.host;
  $("detail").textContent = s.stopped ? "Stopped. Cortex cannot use this browser." : s.status === "online" && s.tabs ? `Working in ${s.tabs === 1 ? "1 tab" : `${s.tabs} tabs`}.` : STATUS[s.status];
  $("sites-title").hidden = !s.sites.length;
  $("sites").replaceChildren(...s.sites.map((site) => Object.assign(document.createElement("li"), { textContent: site })));
  actions.replaceChildren(
    s.stopped ? button("Resume", "primary", () => act({ ask: "stop", stopped: false })) : button("Stop", "primary", () => act({ ask: "stop", stopped: true })),
    button("Open Cortex", "quiet", async () => (await chrome.tabs.create({ url: `${s.url}/settings/connections` }), window.close())),
    button("Disconnect", "quiet", async () => ((found = null), act({ ask: "forget" }))),
  );
}

async function refresh() {
  const s = await ask({ ask: "state" });
  if (!("error" in s)) await show(s);
}
chrome.runtime.onMessage.addListener((m: { changed?: true }) => void (m.changed && refresh()));
found = await offer();
await refresh();
