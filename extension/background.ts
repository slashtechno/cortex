// Keeps a line open to Cortex and does what it asks, on sites the user allowed.
import { disallow, isAllowed, load, save, siteIn } from "./sites.ts";

type Request = { id: number; action: string; input: { tab: number; url: string } & Record<string, unknown> };

let socket: WebSocket | undefined;

async function connect() {
  const { link } = await load();
  if (!link || (socket && socket.readyState <= WebSocket.OPEN)) return;
  const opened = new WebSocket(link.replace(/^http/, "ws"));
  socket = opened;
  // Cortex says something every 20 seconds. Chrome lets this program sleep after 30 seconds without a message.
  opened.onmessage = async ({ data }) => {
    const request: Request = JSON.parse(data);
    if (!request.id) return;
    const answer = await act(request).then(
      (result) => ({ result }),
      (error: Error) => ({ error: error.message }),
    );
    opened.send(JSON.stringify({ id: request.id, ...answer }));
  };
}

async function act({ action, input }: Request): Promise<unknown> {
  if (action === "tabs") {
    // Chrome gives the address of a tab only where the site is allowed.
    const { host } = new URL((await load()).link!);
    const tabs = (await chrome.tabs.query({})).filter(
      ({ url }) => /^https?:/.test(url ?? "") && new URL(url!).host !== host,
    );
    return tabs.map(({ id, title, url }) => ({ tab: id, title, url }));
  }
  if (action === "open") {
    await mustBeAllowed(input.url);
    const { id } = await chrome.tabs.create({ url: input.url, active: false });
    return { tab: id, page: await inPage(id!, "read", input) };
  }
  if (action !== "click") return inPage(input.tab, action, input);
  await inPage(input.tab, action, input);
  await new Promise((resolve) => setTimeout(resolve, 700)); // what a click starts takes a moment to show
  return inPage(input.tab, "read", input);
}

async function mustBeAllowed(address: string) {
  const { host, hostname, protocol } = new URL(address);
  const { link, asked = [] } = await load();
  if (!/^https?:$/.test(protocol)) throw new Error("Only http and https addresses can be opened");
  // There an agent could answer its own questions to the user.
  if (host === new URL(link!).host) throw new Error("Agents cannot use Cortex itself");
  if (await isAllowed(hostname)) return;
  if (!asked.includes(hostname)) await save({ asked: [...asked, hostname] });
  throw new Error(`NOT ALLOWED ${hostname}`);
}

/** Runs one of the functions of page.ts in a tab. */
async function inPage(tab: number, action: string, input: object) {
  await loaded(tab);
  const { url } = await chrome.tabs.get(tab).catch(() => {
    throw new Error("That tab was closed");
  });
  if (!url) throw new Error("The page in that tab is on a site the user has not allowed");
  await mustBeAllowed(url);
  const target = { tabId: tab };
  // Once for each page, because it keeps the names it gave out.
  const [there] = await chrome.scripting.executeScript({ target, func: () => Boolean(window.cortex) });
  const [own] = await chrome.scripting.executeScript({
    target,
    func: () => document.querySelector("meta[name=application-name]")?.getAttribute("content") === "Cortex",
  });
  if (own?.result) throw new Error("Agents cannot use Cortex itself"); // it can have more than one address
  if (!there?.result) await chrome.scripting.executeScript({ target, files: ["page.js"] });
  const [answer] = await chrome.scripting.executeScript({
    target,
    args: [action, input],
    func: (action: string, input: object) => {
      try {
        return { result: window.cortex[action]!(input as never) };
      } catch (error) {
        return { error: (error as Error).message };
      }
    },
  });
  const { result, error } = answer!.result as { result?: unknown; error?: string };
  if (error) throw new Error(error);
  return result;
}

/** Waits for a page, but not for ever: some never stop loading, and can be read all the same. */
async function loaded(tab: number) {
  for (let tries = 0; tries < 40; tries++) {
    const { status } = await chrome.tabs.get(tab).catch(() => ({ status: "complete" }));
    if (status === "complete") return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

async function showAsked() {
  const { asked = [] } = await load();
  await chrome.action.setBadgeText({ text: asked.length > 0 ? String(asked.length) : "" });
}

chrome.permissions.onAdded.addListener(async ({ origins = [] }) => {
  const { asked = [] } = await load();
  const sites = origins.map(siteIn);
  await save({ asked: asked.filter((site) => !sites.includes(site)) });
  await connect();
  for (const site of sites) if (asked.includes(site)) socket?.send(JSON.stringify({ allowed: site }));
});

chrome.runtime.onStartup.addListener(async () => {
  const { temporary = [] } = await load();
  await Promise.all(temporary.map(disallow));
  await save({ temporary: [], asked: [] });
});

chrome.storage.onChanged.addListener((changes) => {
  if (changes.asked) showAsked();
  if (!changes.link) return;
  socket?.close();
  socket = undefined;
  connect();
});

// Also wakes this program after Chrome ended it, or after the computer slept.
chrome.alarms.create("connect", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(connect);
showAsked();
connect();
