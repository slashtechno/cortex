// A mail connection's move or flag on messages, in the user's words; a message id is named by the search result that listed it.
import { connectionTool, parseMailLine, type ConnectionSummary, type TaskItem, type ToolItem } from "@cortex/shared";

export type MessageNames = Map<string, string>;

/** "slug:id" to "sender · subject", only from each connection's own `search` results; the first listing of an id wins. */
export function messageNames(items: TaskItem[]): MessageNames {
  const names: MessageNames = new Map();
  for (const i of items) {
    if (i.kind !== "tool" || i.state !== "ok" || !i.output) continue;
    const c = connectionTool(i.tool);
    if (c?.tool !== "search") continue;
    for (const line of i.output.split("\n")) {
      const r = parseMailLine(line);
      const key = r && `${c.slug}:${r.id}`;
      if (r && key && !names.has(key)) names.set(key, `${r.from} · ${r.subject}`);
    }
  }
  return names;
}

const FLAGS: Record<string, [string, string]> = { read: ["Mark read", "Mark unread"], starred: ["Star", "Unstar"] };

/** `title`: "Move to Archive in Mail". `slug`: its connection's. `whole`: the title and the messages say everything the call does. */
export type MessageChange = { title: string; slug: string; ids: string[]; whole: boolean };

/** Null for any other call, or one whose arguments do not have this shape. */
export function messageChange(t: Pick<ToolItem, "tool" | "args">, connections?: ConnectionSummary[]): MessageChange | null {
  const c = connectionTool(t.tool, connections);
  const { ids, ...rest } = t.args;
  if (!c || !Array.isArray(ids) || !ids.length || !ids.every((id) => typeof id === "string")) return null;
  const flags = Object.entries(FLAGS).flatMap(([k, [on, off]]) => (typeof rest[k] === "boolean" ? [rest[k] ? on : off] : []));
  const words = c.tool === "move" && typeof rest.to === "string" ? `Move to ${rest.to}` : c.tool === "flag" && flags.length ? flags.join(", ") : null;
  if (!words) return null;
  // Any argument the title does not name could change what the call does.
  const named = c.tool === "move" ? ["to"] : Object.keys(FLAGS);
  return { title: `${words} in ${c.name}`, slug: c.slug, ids: [...new Set(ids)], whole: Object.keys(rest).every((k) => named.includes(k)) };
}

/** "Ann · Lunch? · 12@INBOX", or the id alone when no search in the task listed it. */
export const nameOf = (slug: string | undefined, id: string, names?: MessageNames) => [names?.get(`${slug}:${id}`), id].filter(Boolean).join(" · ");
