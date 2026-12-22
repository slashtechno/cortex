// The popup: connects from a Cortex page, allows sites and takes them back, and stops Cortex.
import { CONNECT_ATTRIBUTE, LINK_VERSION, siteOf, VERSION_ATTRIBUTE } from "@cortex/shared";
import { patternOf } from "./sites.ts";
import { originsOf, session, type Cortex, type PopupReply, type PopupRequest, type PopupState } from "./state.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ask = (m: PopupRequest) => chrome.runtime.sendMessage<PopupRequest, PopupReply>(m);

const [front] = await chrome.tabs.query({ active: true, currentWindow: true });
const site = siteOf(front?.url ?? "") ?? undefined;

/** The Cortex in front, if its page offers to connect; `mismatch` when it speaks another version. The address comes from the tab, since any page can claim to be Cortex. */
async function offer(): Promise<(Cortex & { mismatch: boolean }) | null> {
  if (front?.id === undefined || !front.url?.startsWith("http")) return null;
  const read = (attributes: string[]) => attributes.map((a) => document.querySelector(`[${a}]`)?.getAttribute(a) ?? null);
  const [r] = await chrome.scripting.executeScript({ target: { tabId: front.id }, func: read, args: [[CONNECT_ATTRIBUTE, VERSION_ATTRIBUTE]] }).catch(() => []);
  const [name, version] = r?.result ?? [];
  return name || version ? { url: new URL(front.url).origin, name: name ?? "", mismatch: !!version && version !== String(LINK_VERSION) } : null;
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

/** Chrome asks the user, and the worker hears the answer. */
async function allow(s: string) {
  // A Connect the user turned down must not go through because its address is now allowed as a site.
  void session.answered();
  await chrome.permissions.request(patternOf(s));
  await refresh();
}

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

/** A question above the rest, so what is below, Stop included, stays in reach. */
function question(title: string, detail: string, b: HTMLButtonElement) {
  const h = document.createElement("h2");
  h.textContent = title;
  const p = document.createElement("p");
  p.textContent = detail;
  $("question").replaceChildren(h, p, b);
}

function row(s: string) {
  const li = document.createElement("li");
  const name = document.createElement("span");
  name.textContent = s === "*" ? "Every site" : s;
  const remove = button("Remove", "quiet", async () => (await chrome.permissions.remove(patternOf(s)), refresh()));
  remove.setAttribute("aria-label", `Remove ${name.textContent}`);
  li.append(name, remove);
  return li;
}

function show(s: PopupState) {
  $("error").textContent = "";
  $("question").replaceChildren();
  $("sites").hidden = !s.host;
  const offered = found?.name && !found.mismatch && s.url !== found.url ? { url: found.url, name: found.name } : null;
  const actions = $("actions");
  if (!s.host) {
    if (found?.mismatch) {
      $("title").textContent = `${new URL(found.url).host} needs another version`;
      $("detail").textContent = "If this is your Cortex, download the extension from it again, replace its folder, then press Reload in chrome://extensions.";
    } else if (offered) {
      $("title").textContent = `Connect to ${new URL(offered.url).host}?`;
      $("detail").textContent = "This Cortex can then ask you to use sites in this browser.";
      return actions.replaceChildren(button("Connect", "primary", () => connect(offered)));
    } else {
      $("title").textContent = "Not connected";
      $("detail").textContent = "In Cortex, open Settings, Connections, add Your browser, then click this icon on that page.";
    }
    return actions.replaceChildren();
  }
  const [asked] = s.asks;
  if (offered)
    question(
      `Connect to ${new URL(offered.url).host} instead?`,
      `It replaces ${s.host} and starts with no sites.`,
      button("Connect", "primary", () => connect(offered)),
    );
  else if (asked)
    question(
      `Allow ${asked}?`,
      "A task waits for this site. Every task set to this browser can then use it.",
      button("Allow", "primary", () => allow(asked)),
    );
  $("title").textContent = s.host;
  $("detail").textContent = s.stopped ? "Stopped. Cortex cannot use this browser." : s.status === "online" && s.tabs ? `Working in ${s.tabs === 1 ? "1 tab" : `${s.tabs} tabs`}.` : STATUS[s.status];
  const away = !s.stopped && s.status === "offline";
  const stop = s.stopped ? button("Resume", "primary", () => act({ ask: "stop", stopped: false })) : button("Stop", away || asked ? "quiet" : "primary", () => act({ ask: "stop", stopped: true }));
  actions.replaceChildren(
    ...(away ? [button("Open Cortex", "primary", async () => (await chrome.tabs.create({ url: s.url! }), window.close()))] : []),
    stop,
    button("Disconnect", "quiet", async () => ((found = null), act({ ask: "forget" }))),
  );
  $("none").hidden = s.sites.length > 0;
  $("list").replaceChildren(...s.sites.map(row));
  const { offer } = s;
  $("more").replaceChildren(...(offer && offer !== asked ? [button(`Allow ${offer}`, "plain", () => allow(offer))] : []));
}

async function refresh() {
  const s = await ask({ ask: "state", ...(site ? { front: site } : {}) });
  if (!("error" in s)) show(s);
}
chrome.runtime.onMessage.addListener((m: { changed?: true }) => void (m.changed && refresh()));
await refresh();
// Chrome answers only once the page in front has loaded.
found = await offer();
if (found) await refresh();
