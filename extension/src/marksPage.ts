// Runs in a tab Cortex works in, and draws a border, a label and its cursor. Nothing here takes a click or is part of what a task reads.
import { MARKS_PORT, type Mark } from "./state.ts";

const MOVE_MS = 180;
const STYLE = `
  :host { all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none; }
  :host([hidden]) { display: none; }
  .edge { position: absolute; inset: 0; box-shadow: inset 0 0 0 2px oklch(0.72 0.16 65), inset 0 0 28px oklch(0.72 0.16 65 / 0.45); }
  .label { position: absolute; bottom: 16px; left: 50%; translate: -50%; display: flex; align-items: center; gap: 8px; padding: 7px 14px; border-radius: 99px;
    background: oklch(0.17 0.005 85); color: oklch(0.94 0.005 85); font: 500 13px/1.4 system-ui, sans-serif; white-space: nowrap; box-shadow: 0 2px 12px oklch(0 0 0 / 0.3); }
  .label::before { width: 8px; height: 8px; border-radius: 50%; background: oklch(0.8 0.14 70); content: ""; }
  .cursor { position: absolute; top: -3px; left: -3px; width: 26px; height: 26px; filter: drop-shadow(0 1px 3px oklch(0 0 0 / 0.4)); transition: translate ${MOVE_MS}ms ease-out; }
  .press { position: absolute; top: -18px; left: -18px; width: 36px; height: 36px; border-radius: 50%; background: oklch(0.72 0.16 65 / 0.5); opacity: 0; }
  @media (prefers-reduced-motion: reduce) { .cursor { transition: none; } }
`;
// lucide's mouse-pointer-2.
const CURSOR = "M4.037 4.688a.495.495 0 0 1 .651-.651l16 6.5a.5.5 0 0 1-.063.947l-6.124 1.58a2 2 0 0 0-1.438 1.435l-1.579 6.126a.5.5 0 0 1-.947.063z";

function draw() {
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  const root = host.attachShadow({ mode: "closed" });
  // A page's own policy can refuse a style element, but not this.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(STYLE);
  root.adoptedStyleSheets = [sheet];
  const part = (name: string) => {
    const d = document.createElement("div");
    d.className = name;
    root.append(d);
    return d;
  };
  part("edge");
  part("label").textContent = "Cortex is using this tab";
  const press = part("press");
  const svg = (name: string, attributes: Record<string, string>) => {
    const e = document.createElementNS("http://www.w3.org/2000/svg", name);
    for (const [k, v] of Object.entries(attributes)) e.setAttribute(k, v);
    return e;
  };
  const cursor = svg("svg", { class: "cursor", viewBox: "0 0 24 24", fill: "oklch(0.72 0.16 65)", stroke: "white", "stroke-width": "1.5" });
  cursor.append(svg("path", { d: CURSOR }));
  cursor.style.display = "none";
  root.append(cursor);
  document.documentElement.append(host);
  return { host, cursor, press };
}

let drawn: ReturnType<typeof draw> | null = null;

/** Returns how long it takes to see. */
function show(m: Mark): number {
  if (!drawn) return 0;
  const { host, cursor, press } = drawn;
  if (m.mark === "hidden") {
    host.hidden = m.hidden;
    return 0;
  }
  const at = `${m.x}px ${m.y}px`;
  const first = cursor.style.display === "none";
  const moved = !first && cursor.style.translate !== at;
  cursor.style.display = "";
  cursor.style.translate = press.style.translate = at;
  if (m.mark === "press")
    press.animate(
      [
        { opacity: 1, scale: "0.4" },
        { opacity: 0, scale: "1.4" },
      ],
      { duration: 450, easing: "ease-out" },
    );
  return moved && document.visibilityState === "visible" ? MOVE_MS : 0;
}

const once = globalThis as { cortexMarks?: true };
if (!once.cortexMarks) {
  once.cortexMarks = true;
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== MARKS_PORT) return;
    drawn?.host.remove();
    const mine = draw();
    drawn = mine;
    port.onDisconnect.addListener(() => {
      mine.host.remove();
      if (drawn === mine) drawn = null;
    });
  });
  chrome.runtime.onMessage.addListener((m: Mark, _sender, reply) => {
    if (!m.mark) return;
    setTimeout(reply, show(m));
    return true;
  });
}
