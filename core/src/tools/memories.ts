// Memory tools: remember saves a suggestion the user keeps, forget deletes one; search_memories reads kept memories that are not loaded.
import { z } from "zod";
import { MEMORY_CHARS } from "../memories/index.ts";
import { defineTool } from "./spec.ts";
import { UNCATEGORIZED } from "../store/index.ts";

export const remember = defineTool({
  name: "remember",
  description:
    "Save a short memory that later tasks load once the user keeps it. Only for a lasting preference or fact the user states, or what they ask to remember. Leave out progress, findings and how something was done: those belong in a file.",
  schema: z.object({
    text: z.string().min(1).max(MEMORY_CHARS).describe(`At most ${MEMORY_CHARS} characters; keep detail in a file`),
    kind: z.enum(["fact", "instruction"]).default("fact").describe("fact: true of the user or their work; instruction: a standing order they gave"),
    // The project by default: its memories are still found from elsewhere, while one loaded everywhere sways tasks it has nothing to do with.
    scope: z.enum(["project", "everywhere"]).default("project").describe("project: loaded in this task's project, for memories about its work; everywhere: in every task, for memories about the user"),
  }),
  gate: () => ({ kind: "suggest" }),
  // Uncategorized has no narrower place, so a memory about one piece of work would sway every task.
  check: (a, ctx) =>
    a.scope === "project" && ctx.task.projectId === UNCATEGORIZED
      ? "This task is in the Uncategorized project, whose memories load in every task. If it is about the user, or they asked to remember it, call again with scope everywhere; otherwise leave it out."
      : null,
  async run(a, ctx) {
    const projectId = a.scope === "everywhere" ? UNCATEGORIZED : ctx.task.projectId;
    const n = ctx.services.memories.create({ projectId, kind: a.kind, text: a.text, origin: "agent", kept: false, sourceTaskId: ctx.task.id, sourceCallId: ctx.callId });
    return {
      ok: true,
      output: n.keptAt ? `Memory ${n.id} is already kept.` : `Suggested memory ${n.id}. Tasks load it once the user keeps it; carry on.`,
    };
  },
});

export const forget = defineTool({
  name: "forget",
  description: "Delete a kept memory. Find its id with search_memories.",
  schema: z.object({ id: z.string().min(1).describe("The memory's id, such as n_...") }),
  gate(a, at) {
    const memory = at.memory?.(a.id);
    return { kind: "kept", summary: "Delete a memory the user kept", args: { ...a, text: memory?.text }, ...(memory ? { target: { name: memory.text } } : {}) };
  },
  check: (a, ctx) => (ctx.services.memories.get(a.id) ? null : `No memory ${a.id}.`),
  async run(a, ctx) {
    return ctx.services.memories.remove(a.id) ? { ok: true, output: `Deleted memory ${a.id}.` } : { ok: false, output: `No memory ${a.id}.` };
  },
});

export const searchMemories = defineTool({
  name: "search_memories",
  description: "Search every saved memory, including other projects' memories and ones too many to load into this task, or list them all.",
  schema: z.object({ query: z.string().max(300).optional().describe("Leave out to list every memory") }),
  replay: "safe",
  gate: () => null,
  async run(a, ctx) {
    const hits = ctx.services.memories.find(a.query, ctx.task.projectId);
    return {
      ok: true,
      output: hits.length ? hits.map((n) => `- ${n.id} (${n.kind}${n.project ? `, ${n.project}` : ""}): ${n.text}`).join("\n") : a.query?.trim() ? "No memories match." : "There are no memories.",
    };
  },
});
