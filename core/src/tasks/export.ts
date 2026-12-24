// A task's conversation as one Markdown document, to read or keep outside Cortex.
import { toolSubject, wallClock, type TaskItem } from "@cortex/shared";
import type { RootContent } from "mdast";
import { toMarkdown } from "mdast-util-to-markdown";

/** What goes in besides the messages, replies and notices. */
export type Include = { reasoning: boolean; tools: boolean };

const text = (value: string) => ({ type: "text" as const, value });
// Already Markdown: an html node is written out as it is, where a text node would be escaped.
const written = (value: string): RootContent => ({ type: "html", value: value.trim() });
const code = (value: string): RootContent => ({ type: "code", value });
const label = (value: string): RootContent => ({ type: "paragraph", children: [{ type: "strong", children: [text(value)] }] });

type Part = { from: string; at?: number; body: RootContent[] };

function part(i: TaskItem, include: Include): Part | null {
  switch (i.kind) {
    case "user":
      return { from: "You", at: i.at, body: [written(i.text)] };
    case "assistant": {
      const thinking = include.reasoning && i.thinking?.trim();
      const body: RootContent[] = [
        ...(thinking ? [label("Reasoning"), { type: "blockquote" as const, children: [{ type: "html" as const, value: thinking }] }] : []),
        ...(i.text.trim() ? [written(i.text)] : []),
      ];
      return body.length ? { from: "Cortex", at: i.at, body } : null;
    }
    case "tool":
      return include.tools ? { from: "Cortex", at: i.startedAt, body: [label(i.tool), code(toolSubject(i)), ...(i.output ? [code(i.output)] : [])] } : null;
    case "notice":
      return { from: i.source[0]!.toUpperCase() + i.source.slice(1), at: i.at, body: [i.source === "job" ? code(i.text) : written(i.text)] };
    case "error":
      return { from: "Error", body: [{ type: "paragraph", children: [text(i.text)] }] };
    // Bookkeeping: what was compacted is here in full.
    case "compact":
    case "context":
      return null;
  }
}

export function exportMarkdown(title: string, items: TaskItem[], include: Include, timeZone: string): string {
  const children: RootContent[] = [{ type: "heading", depth: 1, children: [text(title)] }];
  let last: string | undefined;
  for (const i of items) {
    const p = part(i, include);
    if (!p) continue;
    // One heading for a reply and the steps that led to it.
    if (p.from !== "Cortex" || last !== "Cortex") children.push({ type: "heading", depth: 2, children: [text(p.at ? `${p.from}, ${wallClock(timeZone, p.at)}` : p.from)] });
    children.push(...p.body);
    last = p.from;
  }
  return toMarkdown({ type: "root", children });
}
