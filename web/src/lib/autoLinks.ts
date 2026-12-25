// Mentions of a task's files in a reply become links however the model wrote them: a path, a bare file name, or either as inline code.
// Only the literal names of files the task knows are looked for, so nothing is guessed from the shape of the text.
import type { Link, Nodes, PhrasingContent } from "mdast";
import { findAndReplace, type RegExpMatchObject } from "mdast-util-find-and-replace";
import { baseName } from "./files.ts";
import { fileHref, fileTarget, lineNumber, workspacePath } from "./panel.ts";

/** Each way a reply may name a known file: its path from the task's folder, and its file name when no other known file shares it. */
function mentionNames(folder: string, known: ReadonlySet<string>): Map<string, string> {
  const names = new Map<string, string>();
  const shared = new Set<string>();
  for (const p of known) {
    if (p.startsWith(`${folder}/`)) names.set(p.slice(folder.length + 1), p);
    const n = baseName(p);
    if (names.has(n) && names.get(n) !== p) shared.add(n);
    else names.set(n, p);
  }
  for (const n of shared) if (!known.has(`${folder}/${n}`)) names.delete(n);
  return names;
}

const isNameChar = (c: string | undefined) => !!c && (c.toLowerCase() !== c.toUpperCase() || (c >= "0" && c <= "9") || "_-/".includes(c));

/** Whether a match stands alone: not part of a longer name, though a sentence's full stop may follow it. */
function standsAlone(m: RegExpMatchObject, length: number): boolean {
  const before = m.input[m.index - 1];
  const after = m.input[m.index + length];
  if (isNameChar(before) || before === ".") return false;
  // A full stop may follow a name, and so may a colon, which may start its line.
  if (after === ":") return true;
  return after === "." ? !isNameChar(m.input[m.index + length + 1]) : !isNameChar(after);
}

const link = (path: string, child: PhrasingContent, line?: number): Link => ({ type: "link", url: fileHref(path, line ? `L${line}` : undefined), children: [child] });

/** "app.py:12" as the name and its line; text with no line after a colon is all name. */
function splitLine(text: string): { name: string; line?: number } {
  const at = text.lastIndexOf(":");
  const line = at > 0 ? lineNumber(text.slice(at + 1)) : undefined;
  return line ? { name: text.slice(0, at), line } : { name: text };
}

/** The digits of a ":12" that starts a text, as the text it takes and the line. */
function leadingLine(text: string): { taken: number; line: number } | null {
  if (!text.startsWith(":")) return null;
  let end = 1;
  while (end < text.length && text[end]! >= "0" && text[end]! <= "9") end++;
  const line = lineNumber(text.slice(1, end));
  return line && !isNameChar(text[end]) ? { taken: end, line } : null;
}

/** Rewrites the tree in place; text inside a link or code is left alone. */
export function linkMentions(tree: Nodes, folder: string, known: ReadonlySet<string>) {
  if (!known.size) return;
  const names = mentionNames(folder, known);
  const codeTarget = (value: string) => {
    const { name, line } = splitLine(value.trim());
    const w = workspacePath(name, folder);
    const path = names.get(name) ?? (w && known.has(w) ? w : undefined);
    return path ? { path, line } : undefined;
  };
  // Inline code names a file when its whole text does, a line after it included.
  const walk = (n: Nodes) => {
    if (!("children" in n) || n.type === "link" || n.type === "linkReference") return;
    n.children = n.children.map((c) => {
      const t = c.type === "inlineCode" ? codeTarget(c.value) : undefined;
      if (t) return link(t.path, c as PhrasingContent, t.line);
      walk(c as Nodes);
      return c;
    }) as typeof n.children;
  };
  walk(tree);
  // Longest first, so data/water.json is linked whole before water.json is looked for.
  const list = [...names.keys()]
    .sort((a, b) => b.length - a.length)
    .map((text) => [text, (match: string, m: RegExpMatchObject) => (standsAlone(m, match.length) ? link(names.get(text)!, { type: "text", value: match }) : false)] as const);
  findAndReplace(tree, list as never, { ignore: ["link", "linkReference", "inlineCode", "code"] });
  // A ":12" right after a linked name joins the link as its line.
  const lines = (n: Nodes) => {
    if (!("children" in n)) return;
    const kids = n.children as Nodes[];
    for (let i = 0; i < kids.length - 1; i++) {
      const a = kids[i]!;
      const b = kids[i + 1]!;
      const target = a.type === "link" ? fileTarget(a.url) : null;
      const l = target && !target.at && b.type === "text" ? leadingLine(b.value) : null;
      if (!l || a.type !== "link" || b.type !== "text") continue;
      const label = a.children[0];
      if (label?.type === "text") label.value += b.value.slice(0, l.taken);
      a.url = fileHref(target!.path, `L${l.line}`);
      b.value = b.value.slice(l.taken);
    }
    for (const k of kids) lines(k);
  };
  lines(tree);
}
