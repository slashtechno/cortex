// Sandboxed — app-local state, not a network egress or vault-secret read (permissions/tiers.ts).
// Write-only: the model already sees the current full content on every turn via the system
// prompt (run/systemPrompt.ts), so a separate read_memory tool would just re-fetch what's already
// in context.
import { z } from "zod";
import type { ToolDef } from "../run/toolDef.ts";
import { writeMemory } from "../memory/memory.ts";

const updateMemorySchema = z.object({ content: z.string() });

export const updateMemoryTool: ToolDef = {
  name: "update_memory",
  // "shown in full every turn" is only true while systemPrompt.ts injects the whole file
  // uncapped — keep this description in sync with that if size limits or partial retrieval land.
  description:
    "Replace the full contents of your persistent memory file with `content`. It's shown to you in full " +
    "at the start of every turn — use it for standing facts about the user or ongoing work worth carrying " +
    "across conversations. This replaces the ENTIRE file, so include anything from the current content " +
    "you still want to keep.",
  inputSchema: updateMemorySchema,
  trust: "sandboxed",
  execute: async (args: unknown) => {
    const { content } = updateMemorySchema.parse(args);
    await writeMemory(content);
    return { saved: true, length: content.length };
  },
};
