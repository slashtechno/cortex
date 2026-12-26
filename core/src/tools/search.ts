// Finds earlier tasks, in this project or all, and reads one, instead of loading them into every task.
import { describeChildren, MARK, byMeaningOnly, count, startsTurn, taskRef, taskSeq, type TaskHit, type TaskItem } from "@cortex/shared";
import { posix } from "node:path";
import { z } from "zod";
import { MAX_HITS, MAX_QUERY } from "../search/index.ts";
import { defineTool } from "./spec.ts";

const day = (at: number) => new Date(at).toISOString().slice(0, 10);
const marked = (s: string) => s.replaceAll(MARK.open, "[").replaceAll(MARK.close, "]").replace(/\s+/g, " ").trim();
const line = (h: TaskHit) =>
  `- "${h.taskTitle || "Untitled"}"${h.parentTitle ? `, a child of "${h.parentTitle}",` : ""} in ${h.projectName}, ${day(h.at)} (/t/${h.taskId}${h.seq === null ? "" : `#${h.seq}`}${h.role ? `, ${h.role === "user" ? "the user wrote" : "reply"}` : ", title"}${byMeaningOnly(h) ? ", close in meaning" : ""})${h.snippet ? `: ${marked(h.snippet)}` : ""}`;

export const searchTasks = defineTool({
  name: "search_tasks",
  description: "Search other tasks' messages and replies, or list the latest tasks. A search returns each task's best match as a /t/<id>#<n> link for read_task.",
  schema: z.object({
    query: z.string().max(MAX_QUERY).optional().describe("Leave out to list tasks, latest first"),
    project: z.string().optional().describe('"this", a project name, or all (default)'),
  }),
  replay: "safe",
  gate: () => null,
  async run(a, ctx) {
    // The words "this" and "all" win over a project of that name.
    const where = a.project ?? "all";
    const named = where === "this" || where === "all" ? null : ctx.services.search.projectNamed(where);
    if (where !== "this" && where !== "all" && !named) return { ok: false, output: `There is no project "${where}". Projects: ${ctx.services.search.projectNames().join(", ")}.` };
    const scope = { projectId: where === "this" ? ctx.task.projectId : (named?.id ?? null), excludeTaskId: ctx.task.id };
    if (!a.query?.trim()) {
      const all = ctx.services.search.list(scope);
      const latest = all.slice(0, MAX_HITS).map((t) => `- "${t.title || "Untitled"}" in ${t.projectName}, ${day(t.at)}, ${t.state} (/t/${t.id})`);
      if (!latest.length) return { ok: true, output: "There are no other tasks." };
      return { ok: true, output: [`${all.length > latest.length ? `The latest ${latest.length} of ${all.length}` : `All ${count(all.length, "task")}`}:`, ...latest].join("\n") };
    }
    const { hits } = await ctx.services.search.search(a.query, scope, MAX_HITS);
    if (!hits.length) return { ok: true, output: "No other task matches." };
    // As many of the best as one result holds.
    const out = [line(hits[0]!)];
    for (const h of hits.slice(1)) {
      const l = line(h);
      if (out.join("\n").length + 1 + l.length > ctx.resultChars) break;
      out.push(l);
    }
    return { ok: true, output: out.join("\n") };
  },
});

/** A turn's lines, one per seq so a page never splits a step from its calls; hidden steps become one line. */
function turnLines(turn: TaskItem[], o: { steps: boolean; match: number | null }): { seq: number; text: string }[] {
  const out: { seq: number; text: string }[] = [];
  const add = (seq: number, label: string, text = "") => {
    const last = out.at(-1);
    const l = `[${seq}] ${label}${seq === o.match && last?.seq !== seq ? " (the match)" : ""}${text && `: ${text}`}`;
    if (last?.seq === seq) last.text += `\n${l}`;
    else out.push({ seq, text: l });
  };
  const tools = turn.filter((i) => i.kind === "tool");
  // A final reply is a step's text with no calls, as search indexes it.
  const calls = new Set(tools.map((t) => t.seq));
  for (const i of turn) {
    if (i.kind === "user" || (i.kind === "notice" && startsTurn(i))) add(i.seq, `${i.kind === "user" ? "user" : `${i.source} notice`}, ${day(i.at)}`, i.text);
    else if (i.kind === "assistant" && i.text.trim() && !calls.has(i.seq)) add(i.seq, `reply, ${day(i.at)}`, i.text);
    else if (i.kind === "error") add(i.seq, "error", i.text);
    else if (!o.steps) {
      if (i === tools[0]) out.push({ seq: i.seq, text: `  ${count(tools.length, "step")}: read_task with from ${turn[0]!.seq} and steps true` });
    } else if (i.kind === "tool") add(i.seq, `${i.tool} ${JSON.stringify(i.args)} ${i.state}`, i.output);
    else if (i.kind === "assistant" && i.text.trim()) add(i.seq, "step", i.text);
    else if (i.kind === "notice") add(i.seq, `${i.source} notice`, i.text);
  }
  return out;
}

export const readTask = defineTool({
  name: "read_task",
  description: "Read a task's state, folder, messages and final replies, oldest first.",
  schema: z.object({
    task: z.string().min(1).describe("Its id or /t/<id> link; with #<n> it opens at that turn"),
    from: z.number().int().min(0).optional().describe("The [number] to start at"),
    steps: z.boolean().optional().describe("Also give tool calls and their output"),
  }),
  replay: "safe",
  gate: () => null,
  async run(a, ctx) {
    const id = taskRef(a.task);
    const task = ctx.services.search.read(id);
    if (!task) return { ok: false, output: `There is no task ${id}.` };
    const match = taskSeq(a.task);
    const items = task.items.filter((i) => i.kind !== "compact" && i.kind !== "context");
    const starts = items.filter(startsTurn).map((i) => i.seq);
    const start = a.from ?? (match === null ? 0 : (starts.findLast((s) => s <= match) ?? 0));
    const turns: TaskItem[][] = [];
    for (const i of items.filter((i) => i.seq >= start)) {
      if (startsTurn(i) || !turns.length) turns.push([]);
      turns.at(-1)!.push(i);
    }
    // A blank line before each turn.
    const lines = turns.flatMap((turn, n) => turnLines(turn, { steps: !!a.steps, match }).map((l, k) => (n > 0 && k === 0 ? { ...l, text: `\n${l.text}` } : l)));
    const folder = posix.relative(ctx.cwd, task.folder);
    const head = `"${task.title || "Untitled"}" in ${task.projectName} (/t/${id}), ${task.state}${folder ? `, files in ${folder}` : ""}`;
    const steps = a.steps ? " and steps true" : "";
    const prev = starts.findLast((s) => s < start);
    const kids = describeChildren(task.children, id);
    const top = [head, ...(kids ? [kids] : []), ...(prev === undefined ? [] : [`[Earlier: read_task with from ${prev}${steps}]`]), ""];
    if (!lines.length) return { ok: true, output: `${top.join("\n")}\nNo messages${start ? ` from ${start} on` : ""}.` };
    // A page fits one result; a single longer entry is spilled to the task's folder like any long result.
    const more = (seq: number) => `[More follows: read_task with from ${seq}${steps}]`;
    const page = [...top];
    let size = page.join("\n").length;
    for (const [i, l] of lines.entries()) {
      if (i > 0 && size + l.text.length + 1 + more(l.seq).length + 1 > ctx.resultChars) {
        page.push(more(l.seq));
        break;
      }
      page.push(l.text);
      size += l.text.length + 1;
    }
    return { ok: true, output: page.join("\n") };
  },
});
