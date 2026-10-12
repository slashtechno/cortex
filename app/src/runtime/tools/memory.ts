// What the agent remembers between chats. The saved notes are listed in the system prompt with their ids.
import { z } from "zod";
import { addMemory, getMemory, removeMemory } from "../../memory/memory.ts";
import type { ToolSpec } from "../toolSpec.ts";

const rememberSchema = z.object({
  text: z.string().describe("One fact, a sentence or less"),
  project: z.string().optional().describe("A project's slug, to remember this for that project only. Omit it for a fact about the user in general"),
});

const rememberTool: ToolSpec<typeof rememberSchema> = {
  name: "remember",
  description:
    "Save a durable fact so it is in your instructions in every later chat: something about the user or a project that stays true, such as a preference or where something is. " +
    "Not for task progress, things you can look up, or secrets such as passwords and tokens. Put long notes in a file. " +
    "Check the saved notes first and forget a note that is wrong or repeated.",
  schema: rememberSchema,
  gate: (a) => ({ kind: "memory-write", summary: `Remember: ${a.text}`, args: a }),
  run: async (a) => {
    try {
      return { text: `Saved as note ${addMemory(a.text, a.project).id}.` };
    } catch (err) {
      return { text: err instanceof Error ? err.message : String(err), isError: true };
    }
  },
};

const forgetSchema = z.object({ id: z.number().int().describe("The note's id, as listed in the saved notes") });

const forgetTool: ToolSpec<typeof forgetSchema> = {
  name: "forget",
  description: "Delete a saved note that is wrong, out of date or repeated.",
  schema: forgetSchema,
  replay: "safe",
  gate: (a) => {
    const note = getMemory(a.id);
    return note ? { kind: "memory-write", summary: `Forget: ${note.text}`, args: a } : null;
  },
  run: async (a) => (removeMemory(a.id) ? { text: `Deleted note ${a.id}.` } : { text: `No note ${a.id}.`, isError: true }),
};

export const memoryTools: ToolSpec[] = [rememberTool as ToolSpec, forgetTool as ToolSpec];
