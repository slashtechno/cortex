// Note tools: remember saves a suggestion the user keeps, forget deletes one; search_notes reads kept notes that are not loaded.
import { z } from "zod";
import { NOTE_CHARS } from "../notes/index.ts";
import { defineTool } from "./spec.ts";
import { HOME_PROJECT } from "../store/index.ts";

export const remember = defineTool({
  name: "remember",
  description:
    "Save a short note that later tasks load once the user keeps it. Only for a lasting preference or fact the user states, or what they ask to remember. Leave out progress, findings and how something was done: those belong in a file.",
  schema: z.object({
    text: z.string().min(1).max(NOTE_CHARS).describe(`At most ${NOTE_CHARS} characters; keep detail in a file`),
    kind: z.enum(["fact", "instruction"]).default("fact").describe("fact: true of the user or their work; instruction: a standing order they gave"),
    // The project by default: its notes are still found from elsewhere, while one loaded everywhere sways tasks it has nothing to do with.
    scope: z.enum(["project", "everywhere"]).default("project").describe("project: loaded in this task's project, for notes about its work; everywhere: in every task, for notes about the user"),
  }),
  gate: () => ({ kind: "suggest" }),
  // Without a project there is no narrower place, so a note about one piece of work would sway every task.
  check: (a, ctx) =>
    a.scope === "project" && ctx.task.projectId === HOME_PROJECT
      ? "This task has no project, so the note would load in every task. If it is about the user, or they asked to remember it, call again with scope everywhere; otherwise leave it out."
      : null,
  async run(a, ctx) {
    const projectId = a.scope === "everywhere" ? HOME_PROJECT : ctx.task.projectId;
    const n = ctx.services.notes.create({ projectId, kind: a.kind, text: a.text, origin: "agent", kept: false, sourceTaskId: ctx.task.id, sourceCallId: ctx.callId });
    return {
      ok: true,
      output: n.keptAt ? `Note ${n.id} is already kept.` : `Suggested note ${n.id}. Tasks load it once the user keeps it; carry on.`,
    };
  },
});

export const forget = defineTool({
  name: "forget",
  description: "Delete a kept note. Find its id with search_notes.",
  schema: z.object({ id: z.string().min(1).describe("The note's id, such as n_...") }),
  gate(a, at) {
    const note = at.note?.(a.id);
    return { kind: "kept", summary: "Delete a note the user kept", args: { ...a, text: note?.text }, ...(note ? { target: { name: note.text } } : {}) };
  },
  check: (a, ctx) => (ctx.services.notes.get(a.id) ? null : `No note ${a.id}.`),
  async run(a, ctx) {
    return ctx.services.notes.remove(a.id) ? { ok: true, output: `Deleted note ${a.id}.` } : { ok: false, output: `No note ${a.id}.` };
  },
});

export const searchNotes = defineTool({
  name: "search_notes",
  description: "Search every saved note, including other projects' notes and ones too many to load into this task, or list them all.",
  schema: z.object({ query: z.string().max(300).optional().describe("Leave out to list every note") }),
  replay: "safe",
  gate: () => null,
  async run(a, ctx) {
    const hits = ctx.services.notes.find(a.query, ctx.task.projectId);
    return {
      ok: true,
      output: hits.length ? hits.map((n) => `- ${n.id} (${n.kind}${n.project ? `, ${n.project}` : ""}): ${n.text}`).join("\n") : a.query?.trim() ? "No notes match." : "There are no notes.",
    };
  },
});
