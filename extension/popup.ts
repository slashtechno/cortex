import { addToGroup } from "./group.ts";
import { allow, allowAlways, allowedSites, disallow, findLink, loadAsked, loadSites } from "./sites.ts";

const main = document.querySelector("main")!;

function element(name: string, about: object, ...children: Node[]) {
  const made = Object.assign(document.createElement(name), about);
  made.append(...children);
  return made;
}
const text = (textContent: string) => element("p", { textContent });
const heading = (textContent: string) => element("h2", { textContent });
const button = (textContent: string, onclick: () => unknown) =>
  element("button", {
    textContent,
    onclick: () => Promise.resolve(onclick()).then(show, showProblem),
  });

async function showProblem({ message }: Error) {
  await show();
  main.prepend(element("p", { textContent: message, role: "alert" }));
}

/** The tab the user looks at, if it shows a site. Cortex itself cannot be allowed. */
async function tabInFront() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const { protocol, host, hostname } = new URL(tab?.url || "about:blank");
  if (!/^https?:$/.test(protocol) || host === new URL(await findLink()).host) return;
  return { ...tab!, site: hostname };
}

async function show() {
  const { temporary } = await loadSites();
  const sites = await allowedSites();
  const asked = (await loadAsked()).filter((site) => !sites.includes(site));
  const tab = await tabInFront();

  async function allowForNow(site: string) {
    // First, because it waits until an older group and its sites are gone.
    if (tab?.site === site) await addToGroup(tab.id!, tab.windowId);
    await allow(site);
  }
  const ask = (site: string) =>
    element(
      "div",
      {},
      text(site),
      button("Allow", () => allowForNow(site)),
      button("Always", () => allowAlways(site)),
    );
  const here = tab && ![...sites, ...asked].includes(tab.site) ? [tab.site] : [];

  main.replaceChildren(
    ...(asked.length > 0 ? [heading("An agent asks to use"), ...asked.map(ask)] : []),
    ...(here.length > 0 ? [heading("This site"), ...here.map(ask)] : []),
    ...(here.length + asked.length > 0
      ? [
          text(
            "Allow lasts until the Cortex tab group or the browser is closed. If you are on the site, its tab joins the group, and agents can close it.",
          ),
        ]
      : []),
    heading("Agents can use"),
    ...(sites.length === 0 ? [text("No sites yet. An agent that needs one asks for it here.")] : []),
    ...sites.map((site) =>
      element(
        "div",
        {},
        text(site),
        ...(temporary.includes(site) ? [button("Always", () => allowAlways(site))] : []),
        button("Remove", () => disallow(site)),
      ),
    ),
  );
}

show();
