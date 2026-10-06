// Sandboxed — app-local state, not a network egress or vault-secret read (permissions/tiers.ts).
// Write-only: the model already sees the current full content on every turn via the system
// prompt (run/systemPrompt.ts), so a separate read_memory tool would just re-fetch what's already
// in context.
import { z } from "zod";
import type { ToolDef } from "../run/toolDef.ts";
import { MEMORY_MAX_CHARS, applyMemoryEdit, readMemory, writeMemory } from "../memory/memory.ts";

// Flat on purpose: a union schema is harder for a small model to fill in correctly.
const updateMemorySchema = z.object({
  add: z.string().optional().describe("A note to append."),
  old: z.string().optional().describe("Existing text to replace, exactly as it appears in memory. It must match once."),
  new: z.string().optional().describe("The replacement for `old`; empty to delete it."),
});

export const updateMemoryTool: ToolDef = {
  name: "update_memory",
  // "shown in full every turn" is only true while systemPrompt.ts injects the whole file; keep this
  // description in sync with that and with MEMORY_MAX_CHARS.
  description:
    "Change your persistent memory file, shown to you in full at the start of every turn. Use it for standing " +
    "facts about the user or ongoing work worth carrying across conversations. Pass `add` to append a note, or " +
    "`old` and `new` to correct or remove existing text. It cannot rewrite the whole file. " +
    `The file holds at most ${MEMORY_MAX_CHARS} characters.`,
  inputSchema: updateMemorySchema,
  trust: "sandboxed",
  execute: async (args: unknown) => {
    const { add, old, new: replacement } = updateMemorySchema.parse(args);
    if ((add === undefined) === (old === undefined)) throw new Error("Pass either `add`, or `old` with `new`.");
    if (old !== undefined && replacement === undefined) throw new Error("`old` needs a `new` (empty to delete).");
    const next = applyMemoryEdit(await readMemory(), add !== undefined ? { add } : { old: old!, new: replacement! });
    await writeMemory(next);
    return { saved: true, length: next.length, limit: MEMORY_MAX_CHARS };
  },
};
