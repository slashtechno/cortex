// Starts a child task, or sends one of this task's children its next instructions or stops it; each run it finishes reports back here as a notice.
import { z } from "zod";
import { MAX_TITLE } from "@cortex/shared";
import { defineTool } from "./spec.ts";

export const agent = defineTool({
  name: "agent",
  description:
    "Start a child task that works on a separate piece of the job in this task's folder, with the same model and approval mode. With task, give one of this task's children its next instructions (a running child reads them in its current run), or stop it with stop. It returns at once; the child's reply arrives later as a notice, so do not poll it. read_task on this task lists its children.",
  schema: z.object({
    title: z.string().min(1).max(MAX_TITLE).optional().describe("A short title for a new child task"),
    prompt: z.string().min(1).optional().describe("Everything the child needs to know and do; it does not see this conversation"),
    task: z.string().min(1).optional().describe("A child task's id or /t/<id> link, to continue or stop it rather than start one"),
    stop: z.boolean().optional().describe("With task: stop that child"),
  }),
  kinds: ["chat", "scheduled"],
  gate: () => null,
  async run(a, ctx) {
    if (ctx.task.kind === "child") return { ok: false, output: "A child task cannot start its own children." };
    if (a.stop && !a.task) return { ok: false, output: "stop needs task: the id of the child to stop." };
    if (a.task && a.stop) {
      const r = ctx.steerChild({ task: a.task, stop: true });
      return r.ok ? { ok: true, output: `Stopped child task ${r.task.id} ("${r.task.title}").`, child: { id: r.task.id, state: "stopped" } } : r;
    }
    if (!a.prompt) return { ok: false, output: "prompt is required, unless stop is true." };
    if (a.task) {
      const r = ctx.steerChild({ task: a.task, prompt: a.prompt });
      if (!r.ok) return r;
      return { ok: true, output: `Sent to child task ${r.task.id} ("${r.task.title}"). Its reply arrives as a notice.`, child: { id: r.task.id, state: "running" } };
    }
    if (!a.title) return { ok: false, output: "title is required to start a child task; pass task to continue one." };
    const child = ctx.spawnChild({ title: a.title, prompt: a.prompt });
    return { ok: true, output: `Started child task ${child.id} ("${child.title}"). Its result arrives as a notice.`, child: { id: child.id, state: "running" } };
  },
});
