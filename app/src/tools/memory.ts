// Sandboxed — app-local state, not a network egress or vault-secret read (permissions/tiers.ts).
// Write-only: the model already sees every entry on every turn via the system prompt
// (run/systemPrompt.ts), so a separate read_memory tool would just re-fetch what's already in context.
import { z } from "zod";
import type { ToolDef } from "../run/toolDef.ts";
import { MEMORY_MAX_CHARS, changeMemory } from "../memory/memory.ts";

// Flat on purpose: a union schema is harder for a small model to fill in correctly.
const updateMemorySchema = z.object({
  action: z.enum(["add", "edit", "remove"]),
  id: z.string().optional().describe("The entry's id, as shown in your memory (e.g. m3). For edit and remove."),
  text: z.string().optional().describe("The entry's text. For add and edit."),
});

export const updateMemoryTool: ToolDef = {
  name: "update_memory",
  // Entries are all shown every turn only while systemPrompt.ts injects them; keep this description in
  // sync with that and with MEMORY_MAX_CHARS.
  description:
    "Change your persistent memory, shown to you in full at the start of every turn as entries with ids. Use it " +
    "for standing facts about the user or ongoing work worth carrying across conversations. action `add` saves a " +
    "new entry (`text`); `edit` rewrites one (`id`, `text`); `remove` deletes one (`id`). Keep entries short, one " +
    `fact each. Memory holds at most ${MEMORY_MAX_CHARS} characters of entries.`,
  inputSchema: updateMemorySchema,
  trust: "sandboxed",
  execute: async (args: unknown) => {
    const change = updateMemorySchema.parse(args);
    const { id, used } = await changeMemory(change);
    return { saved: true, id, used, limit: MEMORY_MAX_CHARS };
  },
};
