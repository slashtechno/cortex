// Starts a child task that works on its own and reports back to this one as a notice.
import { z } from "zod";
import { MAX_TITLE } from "@cortex/shared";
import { defineTool } from "./spec.ts";

export const agent = defineTool({
  name: "agent",
  description:
    "Start a child task that works on a separate piece of the job in this task's folder, with the same model and approval mode. It returns at once; the child's final reply arrives later as a notice.",
  schema: z.object({
    title: z.string().min(1).max(MAX_TITLE).describe("A short title for the child task"),
    prompt: z.string().min(1).describe("Everything the child needs to know and do; it does not see this conversation"),
  }),
  kinds: ["chat", "scheduled"],
  gate: () => null,
  async run(a, ctx) {
    if (ctx.task.kind === "child") return { ok: false, output: "A child task cannot start its own children." };
    const child = ctx.spawnChild({ title: a.title, prompt: a.prompt });
    return { ok: true, output: `Started child task ${child.id} ("${child.title}"). Its result arrives as a notice.`, child: { id: child.id, state: "running" } };
  },
});
