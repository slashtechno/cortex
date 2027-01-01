import { allow, allowedSites, disallow, load } from "./sites.ts";

const main = document.querySelector("main")!;

function element(name: string, about: object, ...children: Node[]) {
  const made = Object.assign(document.createElement(name), about);
  made.append(...children);
  return made;
}
const text = (textContent: string) => element("p", { textContent });
const heading = (textContent: string) => element("h2", { textContent });
const button = (textContent: string, onclick: () => unknown) =>
  element("button", { textContent, onclick: () => Promise.resolve(onclick()).then(show) });

async function show() {
  const saved = await load();
  const sites = await allowedSites();
  const asked = (saved.asked ?? []).filter((site) => !sites.includes(site));
  const ask = (site: string) => [
    text(site),
    element(
      "div",
      {},
      button("Until the browser closes", () => allow(site, false, saved)),
      button("Always", () => allow(site, true, saved)),
    ),
  ];
  main.replaceChildren(
    ...(asked.length > 0 ? [heading("An agent asks to use"), ...asked.flatMap(ask)] : []),
    heading("Agents can use"),
    ...(sites.length === 0
      ? [
          text(
            "No sites yet. Ask an agent in Cortex for something on a site. It then asks for the site here.",
          ),
        ]
      : []),
    ...sites.map((site) =>
      element(
        "div",
        {},
        text(site),
        button("Remove", () => disallow(site)),
      ),
    ),
  );
}

show();
