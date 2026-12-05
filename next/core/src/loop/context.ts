// Renders a task's log into model messages: the latest context.set is the prefix, and later events append to it.
import type { TaskEvent } from "@cortex/shared";
import type { ChatMessage } from "../ports/model.ts";

export const SYSTEM_TEXT = [
  "Cortex is a tool that works for one person: it answers, researches and carries out tasks they ask for.",
  "Write plainly and briefly. Use Markdown. Write math between $ and $.",
].join("\n");

// The latest context.set gives the system text. Only one carrying a compaction summary replaces the history before it.
export function toMessages(events: TaskEvent[]): ChatMessage[] {
  const contexts = events.filter((e) => e.type === "context.set");
  const ctx = contexts.at(-1);
  const compacted = contexts.findLast((e) => e.type === "context.set" && e.data.summary);
  const start = compacted ? events.indexOf(compacted) : -1;
  const out: ChatMessage[] = ctx?.type === "context.set" ? [{ role: "system", text: ctx.data.system }] : [];
  if (compacted?.type === "context.set") out.push({ role: "user", text: `Summary of the earlier conversation:\n${compacted.data.summary}` });
  for (const e of events.slice(start + 1)) {
    if (e.type === "message.user") out.push({ role: "user", text: e.data.text });
    else if (e.type === "notice") out.push({ role: "user", text: `[${e.data.source}] ${e.data.text}` });
    else if (e.type === "message.assistant") out.push({ role: "assistant", text: e.data.text, toolCalls: e.data.toolCalls });
    else if (e.type === "tool.finished") {
      const call = events.find((x) => x.type === "message.assistant" && x.data.toolCalls.some((c) => c.callId === e.data.callId));
      const tool = call?.type === "message.assistant" ? call.data.toolCalls.find((c) => c.callId === e.data.callId)!.tool : "tool";
      out.push({ role: "tool", callId: e.data.callId, tool, text: e.data.output });
    }
  }
  return out;
}
