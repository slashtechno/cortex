// Keeps a line open to Cortex and does what it asks, on sites the user allowed.
import { addToGroup, closeInGroup, watchGroup } from "./group.ts";
import { allowedSites, findLink, isAllowed, loadAsked, saveAsked } from "./sites.ts";

type Request = {
  id: number;
  /** Sites that sessions wait for. */
  asked?: string[];
  action: string;
  input: { tab: number; url: string } & Record<string, unknown>;
};

const link = findLink();
let socket: WebSocket | undefined;

async function connect() {
  const address = await link;
  if (socket && socket.readyState <= WebSocket.OPEN) return;
  const opened = new WebSocket(address.replace(/^http/, "ws"));
  socket = opened;
  // Cortex says something every 20 seconds. Chrome lets this program sleep after 30 seconds without a message.
  opened.onopen = tellAllowed; // some may have been allowed while Cortex was away
  opened.onmessage = async ({ data }) => {
    const request: Request = JSON.parse(data);
    if (request.asked) return saveAsked(request.asked);
    if (!request.id) return;
    const answer = await act(request).then(
      (result) => ({ result }),
      (error: Error) => ({ error: error.message }),
    );
    opened.send(JSON.stringify({ id: request.id, ...answer }));
  };
}

/** Tells Cortex which sites are allowed, for the sessions that wait for one. */
async function tellAllowed() {
  for (const site of await allowedSites())
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ allowed: site }));
}

async function act({ action, input }: Request): Promise<unknown> {
  if (action === "tabs") {
    const { host } = new URL(await link);
    const sites = await allowedSites();
    const tabs = (await chrome.tabs.query({})).filter(({ url }) => {
      const at = url ? new URL(url) : undefined;
      return at && sites.includes(at.hostname) && at.host !== host;
    });
    return tabs.map(({ id, title, url }) => ({ tab: id, title, url }));
  }
  if (action === "open") {
    await mustBeAllowed(input.url);
    const { id } = await chrome.tabs.create({ url: input.url, active: false });
    await addToGroup(id!);
    return { tab: id, page: await inPage(id!, "read", input) };
  }
  if (action === "close") {
    await closeInGroup(input.tab);
    return "Closed";
  }
  if (action !== "click") return inPage(input.tab, action, input);
  await inPage(input.tab, action, input);
  await new Promise((resolve) => setTimeout(resolve, 700)); // what a click starts takes a moment to show
  return inPage(input.tab, "read", input);
}

async function mustBeAllowed(address: string) {
  const { host, hostname, protocol } = new URL(address);
  if (!/^https?:$/.test(protocol)) throw new Error("Only http and https addresses can be opened");
  // There an agent could answer its own questions to the user.
  if (host === new URL(await link).host) throw new Error("Agents cannot use Cortex itself");
  if (await isAllowed(hostname)) return;
  throw new Error(`NOT ALLOWED ${hostname}`);
}

/** Runs one of the functions of page.ts in a tab. */
async function inPage(tab: number, action: string, input: object) {
  await loaded(tab);
  const { url } = await chrome.tabs.get(tab).catch(() => {
    throw new Error("That tab was closed");
  });
  const { host, hostname } = new URL(url || "about:blank");
  // Does not say which site: it may be a tab of the user's own.
  if (!(await isAllowed(hostname)))
    throw new Error("The page in that tab is on a site the user has not allowed");
  await mustBeAllowed(url!);
  const target = { tabId: tab };
  const [page] = await chrome.scripting.executeScript({ target, func: () => Boolean(window.cortex) });
  // Once for each page, because it keeps the names it gave out.
  if (!page?.result) await chrome.scripting.executeScript({ target, files: ["page.js"] });
  const [answer] = await chrome.scripting.executeScript({
    target,
    args: [host, action, input],
    func: (host: string, action: string, input: object) => {
      // Checked here, in one step with the rest: the tab may have gone to another page since.
      if (location.host !== host) return { error: "The page has changed. Read it again." };
      if (document.querySelector("meta[name=application-name][content=Cortex]"))
        // it can have more than one address
        return { error: "Agents cannot use Cortex itself" };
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
  const asked = await loadAsked();
  await chrome.action.setBadgeText({ text: asked.length > 0 ? String(asked.length) : "" });
}

chrome.storage.onChanged.addListener((changes) => {
  if (changes.asked) showAsked();
  if (changes.temporary) connect().then(tellAllowed);
});

// Also wakes this program after Chrome ended it, or after the computer slept.
watchGroup();
chrome.alarms.create("connect", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(connect);
showAsked();
connect();
