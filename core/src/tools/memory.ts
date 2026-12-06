// Memory tools: remember and forget always ask the user; memory_search reads notes that are not loaded.
import { z } from "zod";
import { NOTE_CHARS } from "../notes/index.ts";
import { defineTool } from "./spec.ts";

export const remember = defineTool({
  name: "remember",
  description: `Save a short note that later tasks load. The user approves each note. A fact is something true about the user or their work; an instruction is a standing order the user gave. At most ${NOTE_CHARS} characters; keep detail in a file.`,
  schema: z.object({
    text: z.string().min(1).max(NOTE_CHARS),
    kind: z.enum(["fact", "instruction"]).default("fact"),
    scope: z.enum(["project", "everywhere"]).default("project").describe("project: tasks in this project; everywhere: every task"),
  }),
  gate: (a) => ({ kind: "always", summary: `remember: ${a.text}` }),
  async run(a, ctx) {
    const projectId = a.scope === "everywhere" ? "p_home" : ctx.task.projectId;
    const n = ctx.services.notes.create({ projectId, kind: a.kind, text: a.text, origin: "agent", sourceTaskId: ctx.task.id, sourceCallId: ctx.callId });
    return { ok: true, output: `Saved note ${n.id}. Tasks started from now on load it.` };
  },
});

export const forget = defineTool({
  name: "forget",
  description: "Archive a note so later tasks no longer load it. The user approves it. Find the note's id with memory_search.",
  schema: z.object({ id: z.string().min(1).describe("The note's id, such as n_..."), text: z.string().max(NOTE_CHARS).optional().describe("The note's text, shown to the user") }),
  gate: (a) => ({ kind: "always", summary: `forget: ${a.text ?? a.id}` }),
  async run(a, ctx) {
    return ctx.services.notes.archive(a.id) ? { ok: true, output: `Archived note ${a.id}.` } : { ok: false, output: `No active note ${a.id}.` };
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
