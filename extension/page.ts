// Reads a page and acts on it, from inside. It runs apart from the page's own scripts, which cannot see it.
import { computeAccessibleName, getRole } from "dom-accessibility-api";
import { mark } from "./marks.ts";

type Actions = Record<string, (input: never) => unknown>;
declare global {
  interface Window {
    cortex: Actions;
  }
}

const letters = 20_000; // for one reading, so that a long page does not fill an agent's memory

/** What an agent can point at. The start is new for each page, so an old one never means something else here. */
const known = new Map<string, HTMLElement>();
const names = new WeakMap<HTMLElement, string>();
const start = Math.random().toString(36).slice(2, 5);

function nameOf(element: HTMLElement): string {
  let name = names.get(element);
  if (!name) {
    name = `${start}${known.size + 1}`;
    names.set(element, name);
    known.set(name, element);
  }
  return name;
}

function find(ref: string): HTMLElement {
  const element = known.get(ref);
  if (!element?.isConnected) throw new Error(`${ref} is not on the page any more. Read it again.`);
  return element;
}

const usable = "a[href], button, input, select, textarea, summary, [contenteditable=true], [onclick]";
const roles = ["button", "link", "checkbox", "radio", "tab", "menuitem", "option", "switch", "combobox"];
const canUse = (element: Element) =>
  element.matches(usable) || roles.includes(element.getAttribute("role") ?? "");

function describe(element: HTMLElement): string {
  const role = getRole(element) ?? element.localName;
  const parts = [`${role} "${computeAccessibleName(element).replace(/\s+/g, " ").slice(0, 150)}"`];
  if (element instanceof HTMLInputElement && ["checkbox", "radio"].includes(element.type))
    parts.push(element.checked ? "on" : "off");
  else if (element instanceof HTMLInputElement && element.type === "password") parts.push("password");
  else if (element instanceof HTMLSelectElement)
    parts.push(
      `has "${element.selectedOptions[0]?.text}" of: ${[...element.options].map(({ text }) => text)}`,
    );
  else if ("value" in element && element.value) parts.push(`has "${element.value}"`);
  else if (element.isContentEditable) parts.push(`has "${element.textContent.trim()}"`);
  if ((element as HTMLButtonElement).disabled) parts.push("disabled");
  return parts.join(", ");
}

/** The page as text, in reading order, with a name in brackets before everything that can be used. */
function readPage(): string {
  const lines: string[] = [];
  let line = "";
  const end = () => {
    if (line.trim()) lines.push(line.replace(/\s+/g, " ").trim());
    line = "";
  };
  const visit = (node: Node) => {
    if (node instanceof Text) line += node.data;
    if (!(node instanceof HTMLElement)) return;
    if (/^(script|style|noscript|template)$/.test(node.localName) || !node.checkVisibility()) return;
    if (canUse(node)) {
      end();
      lines.push(`[${nameOf(node)}] ${describe(node)}`);
      return;
    }
    const inline = getComputedStyle(node).display.startsWith("inline");
    if (!inline) end();
    if (/^h[1-6]$/.test(node.localName)) line = `${"#".repeat(Number(node.localName[1]))} `;
    if (node instanceof HTMLImageElement && node.alt) line += ` (picture: ${node.alt}) `;
    for (const child of (node.shadowRoot ?? node).childNodes) visit(child);
    if (!inline) end();
  };
  visit(document.body);
  end();
  return lines.join("\n");
}

const isText = (element: HTMLElement) =>
  element instanceof HTMLTextAreaElement ||
  (element instanceof HTMLInputElement && !/^(button|submit|checkbox|radio|file|reset)$/.test(element.type));

/** Where a plain link leads, or null for what does something else, such as a button that is built as a link. */
function linkOf(element: HTMLElement) {
  if (!(element instanceof HTMLAnchorElement) || getRole(element) !== "link") return null;
  const here = location.href.split("#")[0];
  return /^https?:/.test(element.href) && element.href.split("#")[0] !== here ? element.href : null;
}

window.cortex ??= {
  read({ from = 0 }: { from?: number }) {
    mark();
    const text = readPage();
    const rest = text.length - from - letters;
    const more = rest > 0 ? `\n\n${rest} more letters. Read on with from: ${from + letters}.` : "";
    return `${document.title}\n${location.href}\n\n${text.slice(from, from + letters)}${more}`;
  },

  /** For the question to the user, so that it says what the page says and not what the agent does. */
  about({ ref }: { ref: string }) {
    const element = find(ref);
    return { what: describe(element), page: `${document.title}\n${location.href}`, link: linkOf(element) };
  },

  click({ ref }: { ref: string }) {
    const element = find(ref);
    // Only goes there: a link is followed without asking in Auto, so nothing else the page has on it may run.
    const link = linkOf(element);
    if (link) {
      location.href = link;
      return;
    }
    element.scrollIntoView({ block: "center" });
    mark(element);
    element.focus();
    if (isText(element)) {
      const options = { key: "Enter", code: "Enter", keyCode: 13, bubbles: true, cancelable: true };
      const goesOn = element.dispatchEvent(new KeyboardEvent("keydown", options));
      element.dispatchEvent(new KeyboardEvent("keyup", options));
      if (goesOn) (element as HTMLInputElement).form?.requestSubmit();
      return;
    }
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"])
      element.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true }));
    element.click();
  },

  fill({ ref, text }: { ref: string; text: string }) {
    const element = find(ref);
    if (element instanceof HTMLInputElement && element.type === "password")
      throw new Error("Only the user types passwords. Ask them to do it in this tab.");
    element.focus();
    mark(element);
    if (element instanceof HTMLSelectElement) {
      const option = [...element.options].find((option) => option.text.trim() === text.trim());
      if (!option)
        throw new Error(`There is no such choice. There are: ${[...element.options].map((o) => o.text)}`);
      element.value = option.value;
    } else if (isText(element)) {
      // The page may have put its own setter over this one, which would hide the change from it.
      const kind = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
      Object.getOwnPropertyDescriptor(kind.prototype, "value")!.set!.call(element, text);
    } else if (element.isContentEditable) {
      getSelection()!.selectAllChildren(element);
      document.execCommand("insertText", false, text); // old, and still the only way editors notice
    } else throw new Error("That is not a field");
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
    return `It has: ${describe(element)}`;
  },
} satisfies Actions;
