// Writes a skill file. The box mounts skills read-only, so this always-asking tool is the only way one changes.
import { z } from "zod";
import { defineTool } from "./spec.ts";

export const skillWrite = defineTool({
  name: "skill_write",
  description: "Create or replace a skill: written instructions for recurring work that every new task lists by name and description. The user approves it.",
  schema: z.object({
    name: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{0,47}$/, "Lowercase letters, digits and -, at most 48")
      .describe("Folder name, such as weekly-report"),
    description: z.string().min(1).max(200).describe("One line: when to use it"),
    body: z.string().min(1).max(20_000).describe("The instructions, in Markdown"),
  }),
  gate: (a) => ({ kind: "always", summary: `skill_write: ${a.name}` }),
  async run(a, ctx) {
    const path = await ctx.services.skills.write(a);
    return { ok: true, output: `Wrote ${path}. Tasks started from now on list it.` };
  },
});
