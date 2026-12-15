// What a call left for the user does, in one line; a mail message id is named by the search result that listed it.
import type { TaskItem, ToolItem } from "@cortex/shared";
import { askOf } from "./asks.ts";
import { toolSubject } from "./format.ts";

// A mail search result line: "12@INBOX | 2026-03-02 10:00 | Ann <ann@example.com> | Lunch? | unread".
const RESULT = /^(\S+@\S+) \| [^|]* \| ([^|]*) \| ([^|]*)/;

/** Message ids to "sender · subject", from the mail searches in the task. */
export function messageNames(items: TaskItem[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const i of items)
    if (i.kind === "tool" && i.output)
      for (const line of i.output.split("\n")) {
        const m = RESULT.exec(line);
        if (m) names.set(m[1]!, `${m[2]!.trim()} · ${m[3]!.trim()}`);
      }
  return names;
}

const FLAGS: Record<string, [string, string]> = { read: ["Mark read", "Mark unread"], starred: ["Star", "Unstar"] };

/** "Move to Archive" and "Ann · Lunch?" for a call on a message; else the call's ask and its subject. */
export function waitingLine(t: ToolItem, names: Map<string, string>): { action: string; subject: string } {
  const id = typeof t.args.id === "string" ? t.args.id : null;
  const op = /^mcp__.+__(\w+)$/.exec(t.tool)?.[1];
  if (!id || !op) return { action: askOf(t).title, subject: toolSubject(t) };
  const flags = Object.entries(FLAGS).flatMap(([k, [on, off]]) => (typeof t.args[k] === "boolean" ? [t.args[k] ? on : off] : []));
  const action = op === "move" && typeof t.args.to === "string" ? `Move to ${t.args.to}` : flags.length ? flags.join(", ") : askOf(t).title;
  return { action, subject: names.get(id) ?? id };
}
