import { allow, allowedSites, disallow, load, save } from "./sites.ts";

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
  if (!saved.link) return main.replaceChildren(...pairing());
  const sites = await allowedSites();
  const { asked = [] } = saved;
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
    ...(sites.length === 0 ? [text("No sites yet. When an agent needs one, it asks here.")] : []),
    ...sites.map((site) =>
      element(
        "div",
        {},
        text(site),
        button("Remove", () => disallow(site)),
      ),
    ),
    heading("Cortex"),
    element(
      "div",
      {},
      text(new URL(saved.link).host),
      button("Disconnect", () => save({ link: "" })),
    ),
  );
}

function pairing() {
  const link = element("input", { type: "url", placeholder: "https://" }) as HTMLInputElement;
  const problem = text("");
  const connect = async () => {
    if (!/^https?:\/\/.+\/api\/browser\/.+/.test(link.value.trim())) {
      problem.textContent = "That is not the link Cortex shows.";
      return;
    }
    await save({ link: link.value.trim() });
    show();
  };
  return [
    text("Paste the link from Settings, Connections in Cortex."),
    link,
    element("button", { textContent: "Connect", onclick: connect }),
    problem,
  ];
}

show();
