// A task's title from its first exchange, once, by the background model; a title the user set is never replaced.
import { stripHidden, type TaskEvent } from "@cortex/shared";
import { z } from "zod";
import type { Store } from "../store/index.ts";
import { titleOf } from "./index.ts";

const SYSTEM = "Write a title for this conversation: at most six words, in the language of the request, no quotes and no full stop.";
const Title = z.object({ title: z.string() });
// A model that stops answering gives up here, so a title is never waited on for good.
const TITLE_MS = 30_000;

/** `limit`: characters the request and the reply may take together, as one tool result for the background model. */
export function createTitler(o: {
  store: Store;
  limit: (taskId: string) => Promise<number>;
  object: (taskId: string, r: { system: string; prompt: string; schema: typeof Title; signal: AbortSignal }) => Promise<z.infer<typeof Title>>;
}) {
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
      const half = Math.floor((await o.limit(taskId)) / 2);
      const clip = (s: string) => stripHidden(s).slice(0, half);
      const r = await o.object(taskId, {
        system: SYSTEM,
        prompt: `Request:\n${clip(first.data.text)}\n\nReply:\n${clip(reply.data.text)}`,
        schema: Title,
        signal: AbortSignal.timeout(TITLE_MS),
      });
      const next = titleOf(r.title.replace(/^["'\s]+|["'.\s]+$/g, ""));
      // The user may have renamed it while the model wrote.
      if (next && o.store.task(taskId)?.title === task.title) o.store.setTitle(taskId, next);
    } catch (e) {
      console.error(`core: titling ${taskId} failed: ${e instanceof Error ? e.message : e}`);
    }
  };
}
