// The popup: connects from a Cortex page, shares the tab in front, and lists the sites Cortex may use.
import { CONNECT_ATTRIBUTE, CONNECTION_ATTRIBUTE, CONNECT_PAGE, LINK_VERSION, VERSION_ATTRIBUTE } from "@cortex/shared";
import type { Cortex, PopupReply, PopupRequest, PopupState } from "./state.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ask = (m: PopupRequest) => chrome.runtime.sendMessage<PopupRequest, PopupReply>(m);

const [front] = await chrome.tabs.query({ active: true, currentWindow: true });

/** The Cortex in front, if its page offers to connect; `mismatch` when it speaks another version. The address comes from the tab, since any page can claim to be Cortex. */
async function offer(): Promise<(Cortex & { mismatch: boolean }) | null> {
  if (front?.id === undefined || !front.url?.startsWith("http")) return null;
  // The question may open before the page has drawn its form.
  const tries = front.url.includes(CONNECT_PAGE.query) ? 50 : 1;
  const read = async (attributes: string[], tries: number) => {
    for (let n = 1; n < tries && !document.querySelector(`[${attributes[1]}]`); n++) await new Promise((ok) => setTimeout(ok, 100));
    return attributes.map((a) => document.querySelector(`[${a}]`)?.getAttribute(a) ?? null);
  };
  const [r] = await chrome.scripting.executeScript({ target: { tabId: front.id }, func: read, args: [[CONNECT_ATTRIBUTE, VERSION_ATTRIBUTE, CONNECTION_ATTRIBUTE], tries] }).catch(() => []);
  const [name, version, connection] = r?.result ?? [];
  return name || version ? { url: new URL(front.url).origin, name: name ?? "", ...(connection ? { connection } : {}), mismatch: !!version && version !== String(LINK_VERSION) } : null;
}

const STATUS = {
  online: "Connected",
  offline: "Open Cortex in a tab of this browser and sign in.",
  outdated: "This extension does not match your Cortex. Download it again from Settings, Connections, and drag the zip onto chrome://extensions.",
};

function button(text: string, look: "primary" | "quiet" | "plain", act: () => Promise<unknown>) {
  const b = document.createElement("button");
  b.textContent = text;
  b.className = look;
  b.onclick = async () => {
    const live = document.querySelectorAll<HTMLButtonElement>("button:enabled");
    for (const x of live) x.disabled = true;
    try {
      await act();
    } catch (e) {
      $("error").textContent = e instanceof Error ? e.message : String(e);
    } finally {
      for (const x of live) x.disabled = false;
    }
  };
  return b;
}
const act = async (m: PopupRequest) => {
  const r = await ask(m);
  if ("error" in r) throw new Error(r.error);
  await refresh();
};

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

/** Always there while connected, so it says when a tab cannot be shared instead of going away. */
function shareButton({ share, shared }: PopupState) {
  const tab = front?.id;
  if (tab !== undefined && shared) return button("Take this tab back", "plain", () => act({ ask: "unshare", tab }));
  if (tab !== undefined && share) return button("Share this tab", "plain", () => act({ ask: "share", tab, site: share }));
  const b = button("This page can't be shared", "plain", async () => {});
  b.disabled = true;
  return b;
}

function row(site: string, length: "now" | "always") {
  const li = document.createElement("li");
  const name = document.createElement("span");
  name.textContent = site;
  const how = document.createElement("small");
  how.textContent = length === "now" ? "For now" : "Always allowed";
  name.append(how);
  const labelled = (b: HTMLButtonElement) => (b.setAttribute("aria-label", `${b.textContent} ${site}`), b);
  li.append(
    name,
    ...(length === "now" ? [labelled(button("Always", "quiet", () => act({ ask: "allow", site, length: "always" })))] : []),
    labelled(button("Remove", "quiet", () => act({ ask: "remove", site }))),
  );
  return li;
}

function show(s: PopupState) {
  const again = found?.connection;
  const offered = found?.name && !found.mismatch && (s.url !== found.url || (again && again !== s.connection)) ? { url: found.url, name: found.name, ...(again ? { connection: again } : {}) } : null;
  const [asked] = s.asks;
  const host = s.url && new URL(s.url).host;
  const actions = $("actions");
  $("error").textContent = "";
  document.querySelector("header")!.hidden = !host && !!offered;
  $("sites").hidden = !host;
  if (!offered && (!host || !asked)) $("question").replaceChildren();
  if (offered) {
    const to = new URL(offered.url).host;
    const [title, detail] = !host
      ? [again ? `Reconnect to ${to} as ${offered.name}?` : `Connect to ${to}?`, "This Cortex can then ask you to use sites in this browser."]
      : s.url === offered.url
        ? [`Reconnect as ${offered.name}?`, "This browser takes over that connection and keeps its sites."]
        : [`Connect to ${to} instead?`, `It replaces ${host} and starts with no sites.`];
    question(title, detail, () => [button("Connect", "primary", () => act({ ask: "connect", cortex: offered }))]);
  } else if (host && asked)
    question(`Use ${asked}?`, "A task waits for this site. It can use it until its tabs leave the Cortex group.", () => [
      button("Allow", "primary", () => act({ ask: "allow", site: asked, length: "now" })),
    ]);
  if (!host) {
    delete $("detail").dataset.state;
    $("title").textContent = found?.mismatch ? `${new URL(found.url).host} needs another version` : "Not connected";
    $("detail").textContent = found?.mismatch
      ? "If this is your Cortex, download the extension from it again and drag the zip onto chrome://extensions."
      : offered
        ? ""
        : "In Cortex, open Settings, Connections, and add Your browser.";
    return actions.replaceChildren();
  }
  $("title").textContent = host;
  const inTabs = s.tabs === 1 ? "1 tab" : `${s.tabs} tabs`;
  $("detail").textContent = s.off
    ? "Off. Tasks wait until you turn it on."
    : s.working
      ? `Working in ${inTabs}`
      : s.status === "online" && s.tabs
        ? `Connected, ${inTabs} in the Cortex group`
        : STATUS[s.status];
  $("detail").dataset.state = s.off ? "off" : s.working ? "working" : s.status;
  if (s.off) actions.replaceChildren(button("Turn on", "primary", () => act({ ask: "switch", off: false })));
  else if (s.status === "offline") actions.replaceChildren(button("Open Cortex", "primary", async () => (await chrome.tabs.create({ url: s.url! }), window.close())));
  else if (s.status === "outdated") actions.replaceChildren();
  else actions.replaceChildren(shareButton(s), ...(s.working ? [button("Stop", "plain", () => act({ ask: "switch", off: true }))] : []));
  $("none").hidden = s.now.length + s.always.length > 0;
  $("list").replaceChildren(...s.now.map((x) => row(x, "now")), ...s.always.map((x) => row(x, "always")));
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
