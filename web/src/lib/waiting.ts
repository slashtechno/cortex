// What a call left for the user does, in one line; a mail message id is named by the search result that listed it.
import { connectionTool, parseMailLine, type TaskItem, type ToolItem } from "@cortex/shared";
import { askOf } from "./asks.ts";
import { toolSubject } from "./format.ts";

/** "connection:id" to "sender · subject", only from each connection's own `search` results; the first listing of an id wins. */
export function messageNames(items: TaskItem[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const i of items) {
    if (i.kind !== "tool" || i.state !== "ok" || !i.output) continue;
    const c = connectionTool(i.tool);
    if (c?.tool !== "search") continue;
    for (const line of i.output.split("\n")) {
      const r = parseMailLine(line);
      const key = r && `${c.connection}:${r.id}`;
      if (r && key && !names.has(key)) names.set(key, `${r.from} · ${r.subject}`);
    }
  }
  return names;
}

const FLAGS: Record<string, [string, string]> = { read: ["Mark read", "Mark unread"], starred: ["Star", "Unstar"] };

/**
 * "Move to Archive in mail" and "Ann · Lunch? · 12@INBOX" for a move or flag on a message; else the call's ask and its subject.
 * `whole`: the line says everything the call does, so its arguments need not show.
 */
export function waitingLine(t: ToolItem, names: Map<string, string>): { action: string; subject: string; whole: boolean } {
  const c = connectionTool(t.tool);
  const id = typeof t.args.id === "string" ? t.args.id : null;
  if (!c || !id || (c.tool !== "move" && c.tool !== "flag")) return { action: askOf(t).title, subject: toolSubject(t), whole: false };
  const { connection, tool: op } = c;
  const flags = Object.entries(FLAGS).flatMap(([k, [on, off]]) => (typeof t.args[k] === "boolean" ? [t.args[k] ? on : off] : []));
  const moves = op === "move" && typeof t.args.to === "string";
  const words = moves ? `Move to ${t.args.to}` : op === "flag" && flags.length ? flags.join(", ") : askOf(t).title.replace(/ in \S+$/, "");
  const name = names.get(`${connection}:${id}`);
  // Any argument the line does not name could change what the call does.
  const named = new Set(["id", ...(moves ? ["to"] : []), ...(op === "flag" ? Object.keys(FLAGS) : [])]);
  return { action: `${words} in ${connection}`, subject: name ? `${name} · ${id}` : id, whole: Object.keys(t.args).every((k) => named.has(k)) };
}
