// Starts a child task that works on its own and reports back to this one as a notice.
import { z } from "zod";
import { defineTool } from "./spec.ts";

export const agent = defineTool({
  name: "agent",
  description:
    "Start a child task that works on a separate piece of the job in this task's folder, with the same model and approval mode. It returns at once; the child's final reply arrives later as a notice. Write the prompt so it stands alone: the child does not see this conversation.",
  schema: z.object({
    title: z.string().min(1).max(80).describe("A short title for the child task"),
    prompt: z.string().min(1).describe("Everything the child needs to know and do"),
  }),
  kinds: ["chat", "updates", "routine_run"],
  gate: () => null,
  async run(a, ctx) {
    if (ctx.task.kind === "child") return { ok: false, output: "A child task cannot start its own children." };
    const child = ctx.spawnChild({ title: a.title, prompt: a.prompt });
    return { ok: true, output: `Started child task ${child.id} ("${child.title}"). Its result arrives as a notice.`, child: { id: child.id, state: "running" } };
  },
});
