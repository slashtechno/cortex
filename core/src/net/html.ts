// HTML from a page or a mail read as text. What CSS hides still reads: telling it apart needs a browser.
import { fromHtml } from "hast-util-from-html";
import { toText } from "hast-util-to-text";

type Tree = ReturnType<typeof fromHtml>;
type HNode = { type: string; tagName?: string; properties?: Record<string, unknown>; children?: HNode[] };

const tidy = (s: string) =>
  s
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** The text of an HTML document or fragment. */
export const textOfHtml = (html: string): string => tidy(toText(fromHtml(html)));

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
  const tree = fromHtml(html) as HNode;
  const title = find(tree, "title");
  const body = tidy(toText((find(tree, "main") ?? find(tree, "article") ?? tree) as Tree));
  const t = title ? toText(title as Tree).trim() : "";
  return t ? `${t}\n\n${body}` : body;
}
