// Compaction: the history before a cut becomes a summary in a new context.set; everything from the cut is sent as it was.
import { CHILDREN_NAMED, describeChildren, type CompactResult, type Settings, type TaskEvent, type ToolDef } from "@cortex/shared";
import type { Store, Task } from "../store/index.ts";
import type { ChatMessage } from "../ports/model.ts";
import { resultLimit } from "./cap.ts";
import { imagesOf, latestSummary, latestUpdate, messagesTokens, readUpTo, toMessages, type Clock } from "./context.ts";
import type { ModelFor } from "./index.ts";
import { readTask } from "../tools/search.ts";
import { isContextError } from "./retry.ts";

const INSTRUCTION =
  "Summarize the conversation so far for whoever continues it: the goal, decisions made, facts learned, files and commands that matter, and what is still open. Quote every instruction and limit the user gave that still holds, such as what not to do or what to ask first, word for word. Keep every time and deadline as it was written, with its UTC offset, and state no time of your own. Use short Markdown bullets. Reply with the summary only.";

const said = (e: TaskEvent) => e.type === "message.user" || e.type === "message.assistant";
// The kept part's size as it is sent after a compaction at `cut`.
const keptTokens = (events: TaskEvent[], cut: number, clock: Clock) =>
  messagesTokens(toMessages([...events, { seq: Infinity, at: 0, type: "context.set", data: { system: "", tools: [], summary: "-", keepFrom: cut } }], clock));
// A tool result is cut as a result for the background model would be; images are named, not sent, since that model may not view them.
const clip =
  (limit: number) =>
  (m: ChatMessage): ChatMessage => {
    if (m.role === "tool" && m.text.length > limit) return { ...m, text: `${m.text.slice(0, limit)}\n[clipped]` };
    if (m.role === "assistant" && m.thinking) return { ...m, thinking: m.thinking.slice(-limit) };
    if (m.role === "user" && m.images?.length) return { role: "user", text: [m.text, ...m.images.map((i) => `[image: ${i.path}]`)].join("\n") };
    return m;
  };

/**
 * Where the kept part starts, or null when nothing before it is left to summarize. By hand: the latest user message.
 * With `keep` (tokens): the earliest of that message and the later steps whose kept part fits, else the latest step.
 * A step's cut is at the first event it had not read, so input that arrived during it is kept.
 */
function cutAt(events: TaskEvent[], from: number, clock: Clock, keep?: number): number | null {
  const latest = events.findLast((e) => e.type === "message.user")?.seq;
  const steps = keep === undefined ? [] : events.flatMap((e) => (e.type === "message.assistant" && readUpTo(e) >= (latest ?? -1) ? [readUpTo(e) + 1] : []));
  const cuts = [...(latest !== undefined ? [latest] : []), ...steps].filter((c) => events.some((e) => e.seq >= from && e.seq < c && said(e)));
  if (keep === undefined) return cuts[0] ?? null;
  return cuts.find((c) => keptTokens(events, c, clock) <= keep) ?? cuts.at(-1) ?? null;
}

/** An automatic compaction keeps at most this share of the window as it was. */
export const KEEP_AT = 0.3;

export const CONTEXT_FULL = "The context is too long for this model's window. Start a new task, or choose a model with a larger window.";

/** No second compaction before a step has run on the first: a takeover or a retry can never compact in a loop. */
export function compactedSinceStep(events: TaskEvent[]): boolean {
  const summary = latestSummary(events)?.seq ?? -1;
  const step = events.findLast((e) => e.type === "message.assistant")?.seq ?? -1;
  return summary > step;
}

/** The next request's size: the larger of a count of its text and the last step's reported input plus what came after it. */
export function nextRequestTokens(events: TaskEvent[], tools: ToolDef[], clock: Clock): number {
  const counted = messagesTokens(toMessages(events, clock), tools);
  // A compaction makes the last step's reported size stale; a context.set that only changes tools does not.
  const compacted = latestSummary(events)?.seq ?? -1;
  const step = events.findLast((e) => e.type === "message.assistant" && !!e.data.usage);
  if (step?.type !== "message.assistant" || !step.data.usage || step.seq < compacted) return counted;
  const { input, cached, output } = step.data.usage;
  const since = events.filter((e) => e.seq > readUpTo(step) && e !== step && e.type !== "context.set");
  return Math.max(counted, input + cached + output + messagesTokens(toMessages(since, clock)));
}

/** `runId` and `keep` come from the loop compacting on its own; `keep` lets it cut inside the latest turn. */
export async function compact(
  deps: { store: Store; model: ModelFor; background: ModelFor; clock: Clock; backgroundWindow: (task: Task) => Promise<number>; limits: () => Settings },
  taskId: string,
  signal: AbortSignal,
  o: { runId?: string; keep?: number } = {},
): Promise<CompactResult> {
  const { store } = deps;
  const task = store.task(taskId);
  if (!task) throw new Error("No such task");
  const events = store.events(taskId);
  const ctx = events.findLast((e) => e.type === "context.set");
  const prior = latestSummary(events);
  const from = prior ? (prior.data.keepFrom ?? prior.seq + 1) : 0;
  const cut = cutAt(events, from, deps.clock, o.keep);
  if (!ctx || cut === null) return { compacted: false, reason: "Nothing to compact: only the latest turn is in context." };

  const old = events.filter((e) => e.seq < cut || e === prior);
  const rendered = toMessages(old, deps.clock);
  // From the whole log: an earlier compaction's kept part starts after older images.
  // Browser screenshots under .cortex/ are left out: read_task finds them, and one per step would crowd the summary.
  const images = [...new Set(events.filter((e) => e.seq < cut).flatMap(imagesOf))].filter((p) => !p.startsWith(".cortex/"));
  const messages = rendered.map(clip(resultLimit(await deps.backgroundWindow(task), deps.limits())));
  messages.push({ role: "user", text: INSTRUCTION });
  const ask = async ({ provider, model }: ReturnType<ModelFor>) => {
    let text = "";
    for await (const c of provider.stream({ model, messages, tools: [], signal })) if (c.type === "text") text += c.delta;
    return text.trim();
  };
  // A background model with a smaller window than the task's may refuse the history; the task's own model then summarizes it.
  let summary = await ask(deps.background(task)).catch((e) => {
    if (!isContextError(e)) throw e;
    return ask(deps.model(task));
  });
  if (!summary) throw new Error("The model returned an empty summary; the context is unchanged.");
  // Edit-and-retry replaced what was summarized, or the task was deleted.
  if (store.task(taskId)?.epoch !== task.epoch) return { compacted: false, reason: "The conversation changed meanwhile, so it was not compacted." };
  // A cut inside the latest turn keeps the user's request word for word.
  const latest = events.findLast((e) => e.type === "message.user");
  if (latest && latest.seq < cut) summary += `\n\nThe user's latest message:\n\n${latest.data.text}`;
  if (images.length) summary += `\n\nImages from the earlier conversation, in the task's folder (read one to view it again): ${images.join(", ")}`;
  // Children started before the cut keep their ids, so the model can still read or continue them.
  const kids = describeChildren(store.children(taskId), taskId, CHILDREN_NAMED);
  if (kids) summary += `\n\n${kids}`;
  if (ctx.data.tools.some((t) => t.name === readTask.name)) summary += `\n\nEarlier log, before [${cut}]: read_task /t/${taskId} (steps true adds tool output).`;
  // The prefix changes here anyway, so it takes the memories, skills and project the task was last given.
  const { auto: _auto, ...base } = ctx.data;
  const update = latestUpdate(events);
  const given = update ? { system: update.data.system, memories: update.data.memories, memoriesMore: update.data.memoriesMore, skills: update.data.skills } : {};
  store.append(taskId, "context.set", { ...base, ...given, summary, keepFrom: cut, ...(o.keep !== undefined ? { auto: true } : {}) }, o.runId);
  return { compacted: true };
}
