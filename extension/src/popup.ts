// The popup: connects from a Cortex page, switches Cortex on and off, and says which sites and tabs it may use.
import { CONNECT_ATTRIBUTE, CONNECTION_ATTRIBUTE, LINK_VERSION, VERSION_ATTRIBUTE } from "@cortex/shared";
import { originsOf, session, type Cortex, type PopupReply, type PopupRequest, type PopupState } from "./state.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ask = (m: PopupRequest) => chrome.runtime.sendMessage<PopupRequest, PopupReply>(m);

const [front] = await chrome.tabs.query({ active: true, currentWindow: true });

/** The Cortex in front, if its page offers to connect; `mismatch` when it speaks another version. The address comes from the tab, since any page can claim to be Cortex. */
async function offer(): Promise<(Cortex & { mismatch: boolean }) | null> {
  if (front?.id === undefined || !front.url?.startsWith("http")) return null;
  const read = (attributes: string[]) => attributes.map((a) => document.querySelector(`[${a}]`)?.getAttribute(a) ?? null);
  const [r] = await chrome.scripting.executeScript({ target: { tabId: front.id }, func: read, args: [[CONNECT_ATTRIBUTE, VERSION_ATTRIBUTE, CONNECTION_ATTRIBUTE]] }).catch(() => []);
  const [name, version, connection] = r?.result ?? [];
  return name || version ? { url: new URL(front.url).origin, name: name ?? "", ...(connection ? { connection } : {}), mismatch: !!version && version !== String(LINK_VERSION) } : null;
}

const STATUS = {
  online: "Connected",
  offline: "Open Cortex in a tab of this browser and sign in.",
  outdated: "This extension is out of date. Download it again from Cortex.",
};

function button(text: string, look: "primary" | "quiet" | "plain", act: () => Promise<unknown>) {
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
  await refresh();
};

/** Chrome asks about the address, and the worker goes on from the answer, since the question may close this popup. */
async function connect(asked: Cortex) {
  void session.set({ asked });
  if (!(await chrome.permissions.request(originsOf(asked.url)))) {
    await session.answered();
    throw new Error("Chrome needs your permission for this address to connect.");
  }
  await act({ ask: "connect" });
}

let found: Awaited<ReturnType<typeof offer>> = null;

// Cortex decides when a question appears, so a click meant for something else must not answer it.
const SETTLE_MS = 500;

/** A question above the rest, so what is below stays in reach. The same one again is left as it is. */
function question(title: string, detail: string, answers: () => HTMLButtonElement[]) {
  if ($("question").querySelector("h2")?.textContent === title) return;
  const h = document.createElement("h2");
  h.textContent = title;
  const p = document.createElement("p");
  p.textContent = detail;
  const row = document.createElement("div");
  row.className = "actions";
  row.append(...answers());
  for (const b of row.querySelectorAll("button")) b.disabled = true;
  setTimeout(() => {
    for (const b of row.querySelectorAll("button")) b.disabled = false;
  }, SETTLE_MS);
  $("question").replaceChildren(h, p, row);
}

function row(site: string, length: "now" | "always") {
  const li = document.createElement("li");
  const name = document.createElement("span");
  name.textContent = site;
  const how = document.createElement("small");
  how.textContent = length === "now" ? "For now" : "Always";
  const remove = button("Remove", "quiet", () => act({ ask: "remove", site }));
  remove.setAttribute("aria-label", `Remove ${site}`);
  li.append(name, how, remove);
  return li;
}

function show(s: PopupState) {
  const again = found?.connection;
  const offered = found?.name && !found.mismatch && (s.url !== found.url || (again && again !== s.connection)) ? { url: found.url, name: found.name, ...(again ? { connection: again } : {}) } : null;
  const [asked] = s.asks;
  const actions = $("actions");
  $("error").textContent = "";
  $("switch").hidden = $("sites").hidden = $("leave").hidden = !s.host;
  $("tab").hidden = !s.host || s.off || !s.front;
  if (!s.host || (!offered && !asked)) $("question").replaceChildren();
  if (!s.host) {
    if (found?.mismatch) {
      $("title").textContent = `${new URL(found.url).host} needs another version`;
      $("detail").textContent = "If this is your Cortex, download the extension from it again, replace its folder, then press Reload in chrome://extensions.";
    } else if (offered) {
      const { host } = new URL(offered.url);
      $("title").textContent = again ? `Reconnect to ${host} as ${offered.name}?` : `Connect to ${host}?`;
      $("detail").textContent = "This Cortex can then ask you to use sites in this browser.";
      return actions.replaceChildren(button("Connect", "primary", () => connect(offered)));
    } else {
      $("title").textContent = "Not connected";
      $("detail").textContent = "In Cortex, open Settings, Connections, add Your browser, then click this icon on that page.";
    }
    return actions.replaceChildren();
  }
  if (offered)
    question(
      s.url === offered.url ? `Reconnect as ${offered.name}?` : `Connect to ${new URL(offered.url).host} instead?`,
      s.url === offered.url ? "This browser takes over that connection and keeps its sites." : `It replaces ${s.host} and starts with no sites.`,
      () => [button("Connect", "primary", () => connect(offered))],
    );
  else if (asked)
    question(`Use ${asked}?`, "A task waits for this site. Allow lasts until its tabs leave the Cortex group.", () => [
      button("Allow", "primary", () => act({ ask: "allow", site: asked, length: "now" })),
      button("Always allow", "plain", () => act({ ask: "allow", site: asked, length: "always" })),
    ]);
  $("title").textContent = s.host;
  $("detail").textContent = s.off ? "Off. Tasks wait until you turn it on." : s.status === "online" && s.tabs ? `${s.tabs === 1 ? "1 tab" : `${s.tabs} tabs`} in the Cortex group.` : STATUS[s.status];
  const toggle = $<HTMLButtonElement>("switch");
  toggle.disabled = false;
  toggle.setAttribute("aria-checked", String(!s.off));
  toggle.onclick = () => ((toggle.disabled = true), void act({ ask: "switch", off: !s.off }).catch((e) => ($("error").textContent = String(e))));
  actions.replaceChildren(...(!s.off && s.status === "offline" ? [button("Open Cortex", "primary", async () => (await chrome.tabs.create({ url: s.url! }), window.close()))] : []));
  if (s.front && front?.id !== undefined) {
    const { site, shared, always } = s.front;
    const tab = front.id;
    $("site").textContent = site;
    $("share").replaceChildren(
      shared ? button("Take back", "plain", () => act({ ask: "unshare", tab })) : button("Share tab", "plain", () => act({ ask: "share", tab, site })),
      ...(always ? [] : [button("Always allow site", "plain", () => act({ ask: "allow", site, length: "always" }))]),
    );
  }
  $("none").hidden = s.now.length + s.always.length > 0;
  $("list").replaceChildren(...s.now.map((x) => row(x, "now")), ...s.always.map((x) => row(x, "always")));
  $("leave").replaceChildren(button("Disconnect", "quiet", async () => ((found = null), act({ ask: "forget" }))));
}

async function refresh() {
  const s = await ask({ ask: "state", ...(front?.id === undefined ? {} : { tab: front.id }) });
  if (!("error" in s)) show(s);
}
chrome.runtime.onMessage.addListener((m: { changed?: true }) => void (m.changed && refresh()));
await refresh();
// Chrome answers only once the page in front has loaded.
found = await offer();
if (found) await refresh();
