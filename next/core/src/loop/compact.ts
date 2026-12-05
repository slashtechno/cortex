// Compaction: everything before the latest turn becomes a summary in a new context.set; the latest turn stays as it is.
import type { CompactResult } from "@cortex/shared";
import type { Store } from "../store/index.ts";
import type { ModelProvider } from "../ports/model.ts";
import { toMessages } from "./context.ts";

const INSTRUCTION =
  "Summarize the conversation so far for whoever continues it: the goal, decisions made, facts learned, files and commands that matter, and what is still open. Use short Markdown bullets. Reply with the summary only.";

export async function compact(deps: { store: Store; model: ModelProvider }, taskId: string, signal: AbortSignal): Promise<CompactResult> {
  const { store } = deps;
  const task = store.task(taskId);
  if (!task) throw new Error("No such task");
  const events = store.events(taskId);
  const ctx = events.findLast((e) => e.type === "context.set");
  const latest = events.findLast((e) => e.type === "message.user");
  const prior = events.findLast((e) => e.type === "context.set" && !!e.data.summary);
  const from = prior?.type === "context.set" ? (prior.data.keepFrom ?? prior.seq + 1) : 0;
  const earlier = latest ? events.filter((e) => e.seq >= from && e.seq < latest.seq && (e.type === "message.user" || e.type === "message.assistant")) : [];
  if (ctx?.type !== "context.set" || !latest || !earlier.length) return { compacted: false, reason: "Nothing to compact: only the latest turn is in context." };

  const messages = toMessages(events.filter((e) => e.seq < latest.seq || e === prior));
  messages.push({ role: "user", text: INSTRUCTION });
  let summary = "";
  for await (const c of deps.model.stream({ model: task.model, messages, tools: [], signal })) if (c.type === "text") summary += c.delta;
  summary = summary.trim();
  if (!summary) throw new Error("The model returned an empty summary; the context is unchanged.");
  store.append(taskId, "context.set", { system: ctx.data.system, tools: ctx.data.tools, summary, keepFrom: latest.seq });
  return { compacted: true };
}
