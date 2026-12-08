// Sends a message to another of the user's tasks, which reads it as a notice from this one and runs on it.
import { z } from "zod";
import { taskRef } from "@cortex/shared";
import { defineTool } from "./spec.ts";

/** Characters a message may hold. */
const MAX_TEXT = 8000;

export const messageTask = defineTool({
  name: "message_task",
  description:
    "Send a message to another of the user's tasks, by its id or /t/<id> link (search_tasks finds one). It arrives there as a notice from this task, not from the user, and that task runs on it with its own approval mode. One message per task until the user writes again.",
  schema: z.object({
    task: z.string().min(1).max(500).describe("The task's id or /t/<id> link"),
    text: z.string().min(1).max(MAX_TEXT),
  }),
  kinds: ["chat"],
  gate: (a) => ({ kind: "message", summary: `message to /t/${taskRef(a.task)}: ${a.text}` }),
  async run(a, ctx) {
    return ctx.services.tasks.message(ctx.task, taskRef(a.task), a.text);
  },
});
