// Models write $x$ despite being told $$: promote it to $$x$$ with Pandoc's rule (no space inside the delimiters, no digit right after the closing $), so "$5 and $6" stays text.
import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";

const SINGLE = /(?<![\\$])\$(?![\s$])((?:[^$\n\\]|\\.)+?)(?<![\s\\])\$(?![\d$])/g;

/** Where the Markdown parser found code or raw HTML, whose dollars stay as written; an unclosed fence runs to the end. */
function verbatim(src: string): [number, number][] {
  const out: [number, number][] = [];
  const walk = (n: Nodes) => {
    if ((n.type === "code" || n.type === "inlineCode" || n.type === "html") && n.position) out.push([n.position.start.offset ?? 0, n.position.end.offset ?? src.length]);
    else if ("children" in n) for (const c of n.children) walk(c);
  };
  walk(fromMarkdown(src));
  return out;
}

export function promoteSingleDollarMath(src: string): string {
  if (!src.includes("$")) return src;
  const promote = (s: string) => s.replace(SINGLE, "$$$$$1$$$$");
  let out = "";
  let at = 0;
  for (const [from, to] of verbatim(src)) {
    out += promote(src.slice(at, from)) + src.slice(from, to);
    at = to;
  }
  return out + promote(src.slice(at));
}
