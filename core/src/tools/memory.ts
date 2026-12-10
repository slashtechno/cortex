// Memory tools: remember and forget always ask the user; memory_search reads notes that are not loaded.
import { z } from "zod";
import { NOTE_CHARS } from "../notes/index.ts";
import { defineTool } from "./spec.ts";
import { HOME_PROJECT } from "../store/index.ts";

export const remember = defineTool({
  name: "remember",
  description: `Save a short note that every later task loads; nothing else carries over between tasks. Call it when the user states a lasting preference or asks to remember something. The user approves each note. At most ${NOTE_CHARS} characters; keep detail in a file.`,
  schema: z.object({
    text: z.string().min(1).max(NOTE_CHARS),
    kind: z.enum(["fact", "instruction"]).default("fact").describe("fact: true of the user or their work; instruction: a standing order they gave"),
    scope: z.enum(["project", "everywhere"]).default("project").describe("project: tasks in this project; everywhere: every task"),
  }),
  gate: (a) => ({ kind: "always", summary: `remember: ${a.text}` }),
  async run(a, ctx) {
    const projectId = a.scope === "everywhere" ? HOME_PROJECT : ctx.task.projectId;
    const n = ctx.services.notes.create({ projectId, kind: a.kind, text: a.text, origin: "agent", sourceTaskId: ctx.task.id, sourceCallId: ctx.callId });
    return { ok: true, output: `Saved note ${n.id}. Tasks started from now on load it.` };
  },
});

export const forget = defineTool({
  name: "forget",
  description: "Delete a note so later tasks no longer load it. The user approves it. Find the note's id with memory_search.",
  schema: z.object({ id: z.string().min(1).describe("The note's id, such as n_..."), text: z.string().max(NOTE_CHARS).optional().describe("The note's text, shown to the user") }),
  gate: (a) => ({ kind: "always", summary: `forget: ${a.text ?? a.id}` }),
  async run(a, ctx) {
    return ctx.services.notes.remove(a.id) ? { ok: true, output: `Deleted note ${a.id}.` } : { ok: false, output: `No note ${a.id}.` };
  },
});

export const memorySearch = defineTool({
  name: "memory_search",
  description: "Search saved notes, including ones too many to load into this task.",
  schema: z.object({ query: z.string().min(1).max(300) }),
  replay: "safe",
  gate: () => null,
  async run(a, ctx) {
    const hits = ctx.services.notes.search(a.query, ctx.task.projectId);
    return { ok: true, output: hits.length ? hits.map((n) => `- ${n.id} (${n.kind}): ${n.text}`).join("\n") : "No notes match." };
  },
});
