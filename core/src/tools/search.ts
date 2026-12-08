// Finds earlier tasks, in this project or all, and reads one, instead of loading them into every task.
import { MARK, byMeaningOnly, type TaskHit } from "@cortex/shared";
import { z } from "zod";
import { MAX_HITS, MAX_QUERY } from "../search/index.ts";
import { defineTool } from "./spec.ts";

const day = (at: number) => new Date(at).toISOString().slice(0, 10);
const marked = (s: string) => s.replaceAll(MARK.open, "[").replaceAll(MARK.close, "]").replace(/\s+/g, " ").trim();
const line = (h: TaskHit) =>
  `- "${h.taskTitle || "Untitled"}" in ${h.projectName}, ${day(h.at)} (/t/${h.taskId}${h.seq === null ? "" : `#${h.seq}`}${h.role ? `, ${h.role === "user" ? "the user wrote" : "reply"}` : ", title"}${byMeaningOnly(h) ? ", close in meaning" : ""})${h.snippet ? `: ${marked(h.snippet)}` : ""}`;

export const searchTasks = defineTool({
  name: "search_tasks",
  description:
    "Search the user's other tasks, in every project or only this one: their messages and final replies, by words, near spellings, titles and, when a search model is set, meaning. Returns each task's best match with a /t/<id> link; read one with read_task.",
  schema: z.object({
    query: z.string().min(1).max(MAX_QUERY),
    project: z.enum(["this", "all"]).default("all").describe('"this" for this project only'),
    limit: z.number().int().min(1).max(MAX_HITS).default(8),
  }),
  replay: "safe",
  gate: () => null,
  async run(a, ctx) {
    const scope = { projectId: a.project === "this" ? ctx.task.projectId : null, excludeTaskId: ctx.task.id };
    const { hits } = await ctx.services.search.search(a.query, scope, a.limit);
    return { ok: true, output: hits.length ? hits.map(line).join("\n") : "No other task matches." };
  },
});

/** A task id from an id or a /t/<id> link, with or without the site, a #seq or Markdown around it. */
export const taskRef = (ref: string) => ref.match(/\/t\/([\w-]+)/)?.[1] ?? ref.trim();

export const readTask = defineTool({
  name: "read_task",
  description: "Read another task's messages and final replies, oldest first. Takes its id or a /t/<id> link, such as one from search_tasks or one the user pasted.",
  schema: z.object({
    task: z.string().min(1).max(500).describe("The task's id or /t/<id> link"),
    from: z.number().int().min(0).optional().describe("The [number] to start at, to read on"),
  }),
  replay: "safe",
  gate: () => null,
  async run(a, ctx) {
    const id = taskRef(a.task);
    const task = ctx.services.search.read(id, a.from);
    if (!task) return { ok: false, output: `There is no task ${id}.` };
    const head = `"${task.title || "Untitled"}" in ${task.projectName} (/t/${id})`;
    if (!task.docs.length) return { ok: true, output: `${head}\n\nNo messages${a.from ? ` from ${a.from} on` : ""}.` };
    // A page fits what one result may hold, so another project's task is spilled into this task's folder only when one message alone is longer.
    const more = (seq: number) => `\n[More follows: read_task with from ${seq}]`;
    const lines: string[] = [head, ""];
    let size = head.length + 1;
    for (const [i, d] of task.docs.entries()) {
      const l = `[${d.seq}] ${d.role === "user" ? "user" : "reply"}, ${day(d.at)}: ${d.text}`;
      if (i > 0 && size + l.length + 1 + more(d.seq).length > ctx.resultChars) {
        lines.push(more(d.seq).slice(1));
        break;
      }
      lines.push(l);
      size += l.length + 1;
    }
    return { ok: true, output: lines.join("\n") };
  },
});
