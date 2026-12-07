// A chat's title from its first exchange, once, by the background model; a title the user set is never replaced.
import { stripHidden, type TaskEvent } from "@cortex/shared";
import type { Store } from "../store/index.ts";
import { titleOf } from "./index.ts";

const SYSTEM = "Write a title for this conversation: at most six words, in the language of the request, no quotes and no full stop.";
const SCHEMA = { type: "object", properties: { title: { type: "string" } }, required: ["title"] };
const CLIP = 1000;
const TITLE_MS = 30_000;

const clip = (s: string) => stripHidden(s).slice(0, CLIP);

export function createTitler(o: { store: Store; object: (r: { taskId: string; system: string; prompt: string; schema: Record<string, unknown>; signal: AbortSignal }) => Promise<unknown> }) {
  // Tried once per task per start, so a failing model is not asked after every run.
  const tried = new Set<string>();
  return async function title(taskId: string) {
    const task = o.store.task(taskId);
    if (task?.kind !== "chat" || tried.has(taskId)) return;
    const events: TaskEvent[] = o.store.events(taskId);
    const first = events.find((e) => e.type === "message.user");
    const reply = events.find((e) => e.type === "message.assistant" && e.data.text.trim());
    if (first?.type !== "message.user" || reply?.type !== "message.assistant" || task.title !== titleOf(first.data.text)) return;
    tried.add(taskId);
    try {
      const r = (await o.object({
        taskId,
        system: SYSTEM,
        prompt: `Request:\n${clip(first.data.text)}\n\nReply:\n${clip(reply.data.text)}`,
        schema: SCHEMA,
        signal: AbortSignal.timeout(TITLE_MS),
      })) as { title?: unknown };
      const next = titleOf(String(r?.title ?? "").replace(/^["'\s]+|["'.\s]+$/g, ""));
      // The user may have renamed it while the model wrote.
      if (next && o.store.task(taskId)?.title === task.title) o.store.setTitle(taskId, next);
    } catch (e) {
      console.error(`core: titling ${taskId} failed: ${e instanceof Error ? e.message : e}`);
    }
  };
}
