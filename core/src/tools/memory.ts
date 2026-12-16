// Memory tools: remember saves a suggestion the user keeps, forget always asks; memory_search reads kept notes that are not loaded.
import { z } from "zod";
import { NOTE_CHARS } from "../notes/index.ts";
import { defineTool } from "./spec.ts";
import { HOME_PROJECT } from "../store/index.ts";

export const remember = defineTool({
  name: "remember",
  description: `Save a short note that tasks load once the user keeps it; nothing else carries over between tasks. Call it when the user states a lasting preference or asks to remember something. It is a suggestion until the user keeps it under Settings, Memory. At most ${NOTE_CHARS} characters; keep detail in a file.`,
  schema: z.object({
    text: z.string().min(1).max(NOTE_CHARS),
    kind: z.enum(["fact", "instruction"]).default("fact").describe("fact: true of the user or their work; instruction: a standing order they gave"),
    // Everywhere by default: most notes are about the person, and a project note missed elsewhere looks like memory not working.
    scope: z.enum(["project", "everywhere"]).default("everywhere").describe("everywhere: every task; project: only tasks in this project, for notes about its work"),
  }),
  gate: (a) => ({ kind: "suggest", summary: `remember${a.scope === "project" ? " for this project" : ""}: ${a.text}` }),
  async run(a, ctx) {
    const projectId = a.scope === "everywhere" ? HOME_PROJECT : ctx.task.projectId;
    const n = ctx.services.notes.create({ projectId, kind: a.kind, text: a.text, origin: "agent", kept: false, sourceTaskId: ctx.task.id, sourceCallId: ctx.callId });
    return {
      ok: true,
      output: n.keptAt ? `Note ${n.id} is already kept.` : `Suggested note ${n.id}. Tasks load it once the user keeps it under Settings, Memory; carry on.`,
    };
  },
});

export const forget = defineTool({
  name: "forget",
  description: "Delete a kept note so tasks no longer load it from their next turn. The user approves it. Find the note's id with memory_search.",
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
