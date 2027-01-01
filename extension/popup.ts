import { allow, allowedSites, disallow, keep, load } from "./sites.ts";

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

async function show() {
  const saved = await load();
  const { temporary = [] } = saved;
  const sites = await allowedSites();
  const asked = (saved.asked ?? []).filter((site) => !sites.includes(site));
  const ask = (site: string) => [text(site), button("Allow", () => allow(site, saved))];
  main.replaceChildren(
    ...(asked.length > 0
      ? [
          heading("An agent asks to use"),
          ...asked.flatMap(ask),
          text("It can use a site until the Cortex tab group or the browser is closed."),
        ]
      : []),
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
        ...(temporary.includes(site) ? [button("Always", () => keep(site))] : []),
        button("Remove", () => keep(site).then(() => disallow(site))),
      ),
    ),
  );
}

show();
