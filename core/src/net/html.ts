// HTML from a page or a mail read as the text a person sees, without parts a browser would not show.
import { fromHtml } from "hast-util-from-html";
import { toText } from "hast-util-to-text";

type Tree = ReturnType<typeof fromHtml>;
type HNode = { type: string; tagName?: string; properties?: Record<string, unknown>; children?: HNode[] };

/** Inline style declarations, lowercased, by property; the last one wins as in CSS. */
function declarations(style: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const d of style.toLowerCase().split(";")) {
    const i = d.indexOf(":");
    if (i > 0)
      out.set(
        d.slice(0, i).trim(),
        d
          .slice(i + 1)
          .replace(/!important/g, "")
          .replace(/\s+/g, ""),
      );
  }
  return out;
}

// Zero in any unit, or at most one pixel.
const tiny = (v: string | undefined) => {
  const m = v?.match(/^(\d*\.?\d+)([a-z%]*)$/);
  return !!m && (Number(m[1]) === 0 || (m[2] === "px" && Number(m[1]) <= 1));
};

// Inline styles only: a class hidden by a stylesheet still reads, so this is a filter, not a guarantee.
function hidden(n: HNode): boolean {
  if (n.type === "comment") return true;
  if (n.type !== "element") return false;
  const p = n.properties ?? {};
  if (n.tagName === "template" || (p.hidden !== undefined && p.hidden !== false)) return true;
  if (String(p.ariaHidden) === "true") return true;
  if (typeof p.style !== "string") return false;
  const s = declarations(p.style);
  const color = s.get("color");
  const background = s.get("background-color") ?? s.get("background");
  return (
    s.get("display") === "none" ||
    s.get("visibility") === "hidden" ||
    s.get("visibility") === "collapse" ||
    s.get("opacity") === "0" ||
    tiny(s.get("font-size")) ||
    tiny(s.get("width")) ||
    tiny(s.get("height")) ||
    tiny(s.get("max-height")) ||
    color === "transparent" ||
    (!!color && color === background)
  );
}

function prune<T extends HNode>(n: T): T {
  if (!n.children) return n;
  return { ...n, children: n.children.filter((c) => !hidden(c)).map(prune) };
}

const tidy = (s: string) =>
  s
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** The visible text of an HTML document or fragment. */
export const visibleText = (html: string): string => tidy(toText(prune(fromHtml(html) as HNode) as Tree));

const find = (n: HNode, tag: string): HNode | null => {
  if (n.type === "element" && n.tagName === tag) return n;
  for (const c of n.children ?? []) {
    const hit = find(c, tag);
    if (hit) return hit;
  }
  return null;
};

/** A page as a reader sees it: its title, then its main or article, or the whole body. */
export function htmlText(html: string): string {
  const tree = prune(fromHtml(html) as HNode);
  const title = find(tree, "title");
  const body = tidy(toText((find(tree, "main") ?? find(tree, "article") ?? tree) as Tree));
  const t = title ? toText(title as Tree).trim() : "";
  return t ? `${t}\n\n${body}` : body;
}
