// What a call left for the user does, in one line; a mail message id is named by the search result that listed it.
import type { TaskItem, ToolItem } from "@cortex/shared";
import { askOf } from "./asks.ts";
import { toolSubject } from "./format.ts";

// A mail search result line: "12@INBOX | 2026-03-02 10:00 | Ann <ann@example.com> | Lunch? | unread".
const RESULT = /^(\S+@\S+) \| [^|]* \| ([^|]*) \| ([^|]*)/;
const MCP = /^mcp__(.+?)__(\w+)$/;

/** "connection:id" to "sender · subject", only from each connection's own `search` results; the first listing of an id wins. */
export function messageNames(items: TaskItem[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const i of items) {
    if (i.kind !== "tool" || i.state !== "ok" || !i.output) continue;
    const m = MCP.exec(i.tool);
    if (m?.[2] !== "search") continue;
    for (const line of i.output.split("\n")) {
      const r = RESULT.exec(line);
      const key = r && `${m![1]}:${r[1]}`;
      if (r && key && !names.has(key)) names.set(key, `${r[2]!.trim()} · ${r[3]!.trim()}`);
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
  const m = MCP.exec(t.tool);
  const id = typeof t.args.id === "string" ? t.args.id : null;
  if (!m || !id || (m[2] !== "move" && m[2] !== "flag")) return { action: askOf(t).title, subject: toolSubject(t), whole: false };
  const [, connection, op] = m;
  const flags = Object.entries(FLAGS).flatMap(([k, [on, off]]) => (typeof t.args[k] === "boolean" ? [t.args[k] ? on : off] : []));
  const moves = op === "move" && typeof t.args.to === "string";
  const words = moves ? `Move to ${t.args.to}` : op === "flag" && flags.length ? flags.join(", ") : askOf(t).title.replace(/ in \S+$/, "");
  const name = names.get(`${connection}:${id}`);
  // Any argument the line does not name could change what the call does.
  const named = new Set(["id", ...(moves ? ["to"] : []), ...(op === "flag" ? Object.keys(FLAGS) : [])]);
  return { action: `${words} in ${connection}`, subject: name ? `${name} · ${id}` : id, whole: Object.keys(t.args).every((k) => named.has(k)) };
}
