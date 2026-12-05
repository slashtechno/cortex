// Renders a task's log into model messages: the latest context.set is the prefix, and later events append to it.
import type { TaskEvent } from "@cortex/shared";
import type { ChatMessage } from "../ports/model.ts";

export const SYSTEM_TEXT = [
  "Cortex is a tool that works for one person: it answers, researches and carries out tasks they ask for.",
  "Write plainly and briefly. Use Markdown. Write math between $ and $.",
].join("\n");

// The latest context.set gives the system text. One carrying a summary replaces everything before its `keepFrom`.
export function toMessages(events: TaskEvent[]): ChatMessage[] {
  const ctx = events.findLast((e) => e.type === "context.set");
  const compacted = events.findLast((e) => e.type === "context.set" && !!e.data.summary);
  const out: ChatMessage[] = ctx?.type === "context.set" ? [{ role: "system", text: ctx.data.system }] : [];
  let from = 0;
  if (compacted?.type === "context.set") {
    out.push({ role: "user", text: `Summary of the earlier conversation:\n${compacted.data.summary}` });
    from = compacted.data.keepFrom ?? compacted.seq + 1;
  }
  const toolOf = new Map<string, string>();
  // Input that lands while a step's calls are still open (a notice to a parked run) waits until their results are in,
  // since chat templates expect results right after the calls.
  const open = new Set<string>();
  let held: ChatMessage[] = [];
  const input = (m: ChatMessage) => (open.size ? held.push(m) : out.push(m));
  for (const e of events) {
    if (e.type === "message.assistant") for (const c of e.data.toolCalls) toolOf.set(c.callId, c.tool);
    if (e.seq < from) continue;
    if (e.type === "message.user") input({ role: "user", text: e.data.text });
    else if (e.type === "notice") input({ role: "user", text: `[${e.data.source}] ${e.data.text}` });
    else if (e.type === "message.assistant") {
      out.push(...held);
      held = [];
      open.clear();
      for (const c of e.data.toolCalls) open.add(c.callId);
      out.push({ role: "assistant", text: e.data.text, toolCalls: e.data.toolCalls });
    } else if (e.type === "tool.finished") {
      out.push({ role: "tool", callId: e.data.callId, tool: toolOf.get(e.data.callId) ?? "tool", text: e.data.output });
      open.delete(e.data.callId);
      if (!open.size) out.push(...held.splice(0));
    }
  }
  out.push(...held);
  return out;
}
