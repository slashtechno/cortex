// The popup: connects from a Cortex page, shows what Cortex is using, and stops it.
import { CONNECT_ATTRIBUTE, LINK_VERSION, VERSION_ATTRIBUTE } from "@cortex/shared";
import { originsOf, session, type Cortex, type PopupReply, type PopupRequest, type PopupState } from "./state.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ask = (m: PopupRequest) => chrome.runtime.sendMessage<PopupRequest, PopupReply>(m);

/** The Cortex in front, if its page offers to connect; `mismatch` when it speaks another version. The address comes from the tab, never from the page. */
async function offer(): Promise<Cortex | "mismatch" | null> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined || !tab.url?.startsWith("http")) return null;
  const read = (attributes: string[]) => attributes.map((a) => document.querySelector(`[${a}]`)?.getAttribute(a) ?? null);
  const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: read, args: [[CONNECT_ATTRIBUTE, VERSION_ATTRIBUTE]] }).catch(() => []);
  const [name, version] = r?.result ?? [];
  if (version && version !== String(LINK_VERSION)) return "mismatch";
  return name ? { url: new URL(tab.url).origin, name } : null;
}

const STATUS = {
  online: "Connected",
  offline: "Open Cortex in a tab of this browser and sign in.",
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

/** Chrome asks about the address, and the worker goes on from the answer, since the question may close this popup. */
async function connect(asked: Cortex) {
  void session.set({ asked });
  if (!(await chrome.permissions.request(originsOf(asked.url)))) throw new Error("Chrome needs your permission for this address to connect.");
  await act({ ask: "connect" });
}

let found: Awaited<ReturnType<typeof offer>> = null;

async function show(s: PopupState) {
  $("error").textContent = "";
  $("sites").replaceChildren();
  $("sites-title").hidden = true;
  const actions = $("actions");
  if (found === "mismatch") {
    $("title").textContent = "This extension is out of date";
    $("detail").textContent = "Download it again on this page, replace its folder, then press Reload in chrome://extensions.";
    return actions.replaceChildren();
  }
  if (found && s.url !== found.url) {
    const asked = found;
    $("title").textContent = `Connect to ${new URL(asked.url).host}?`;
    $("detail").textContent = `This Cortex can then ask you to use sites in this browser.${s.host ? ` It replaces ${s.host}.` : ""}`;
    return actions.replaceChildren(button("Connect", "primary", () => connect(asked)));
  }
  if (!s.host) {
    $("title").textContent = "Not connected";
    $("detail").textContent = "In Cortex, open Settings, Connections, add Your browser, then click this icon on that page.";
    return actions.replaceChildren();
  }
  $("title").textContent = s.host;
  $("detail").textContent = s.stopped ? "Stopped. Cortex cannot use this browser." : s.status === "online" && s.tabs ? `Working in ${s.tabs === 1 ? "1 tab" : `${s.tabs} tabs`}.` : STATUS[s.status];
  $("sites-title").hidden = !s.sites.length;
  $("sites").replaceChildren(...s.sites.map((site) => Object.assign(document.createElement("li"), { textContent: site })));
  const away = !s.stopped && s.status === "offline";
  const open = button("Open Cortex", away ? "primary" : "quiet", async () => (await chrome.tabs.create({ url: `${s.url}/settings/connections` }), window.close()));
  const stop = s.stopped ? button("Resume", "primary", () => act({ ask: "stop", stopped: false })) : button("Stop", away ? "quiet" : "primary", () => act({ ask: "stop", stopped: true }));
  actions.replaceChildren(
    ...(away ? [open, stop] : [stop, open]),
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
