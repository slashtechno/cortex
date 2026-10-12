// Rewinding a chat: an appended entry omits everything from a message onward from the model's context, and the
// view hides it too. Nothing is deleted, so the run store stays append-only.
import type { ConversationView } from "@earendil-works/pi-durable";
import { splitSource } from "@cortex/shared";
import { RewindRefused } from "../port.ts";

type Entry = ConversationView["entries"][number];

export const REWIND = "cortex.rewind";
export type RewindData = { from: number };

// Entries an earlier rewind took out of the conversation.
export function omittedIds(entries: readonly Entry[]): Set<unknown> {
  const out = new Set<unknown>();
  for (const e of entries) for (const edit of e.edits ?? []) if (edit.action === "omit") out.add(edit.target);
  return out;
}

const textOf = (content: unknown) =>
  typeof content === "string" ? content : Array.isArray(content) ? content.map((c: { text?: string }) => c.text ?? "").join("") : "";

// The entries to omit when rewinding to the user message `itemId`, or why that is not possible.
export function planRewind(entries: readonly Entry[], itemId: string): Entry[] {
  const omitted = omittedIds(entries);
  const live = entries.filter((e) => !omitted.has(e.id));
  const at = live.findIndex((e) => String(e.id) === itemId);
  const target = live[at];
  if (!target || target.kind !== "pi.user") throw new RewindRefused("That message is no longer in the chat.", 404);
  const sourced = splitSource(textOf((target.model?.[0] as { content?: unknown } | undefined)?.content)).source;
  if (sourced) throw new RewindRefused("Only your own messages can be edited or retried.", 409);
  const tail = live.slice(at);
  if (tail.some((e) => e.kind === "pi.compaction" || e.kind === "pi.reset")) {
    throw new RewindRefused("The chat was compacted after that message. Edit a later one.", 409);
  }
  return tail;
}
