// Writes a skill file. The box mounts skills read-only, so the agent changes one only through this always-asking tool.
import { z } from "zod";
import { SKILL_NAME, SKILL_NAME_RULE } from "@cortex/shared";
import { MAX_SKILL_TEXT } from "../ports/skills.ts";
import { defineTool } from "./spec.ts";

export const skillWrite = defineTool({
  name: "skill_write",
  description: "Create or replace a skill: written instructions for recurring work that every new task lists by name and description. The user approves it.",
  schema: z.object({
    name: z.string().regex(SKILL_NAME, SKILL_NAME_RULE).describe("Folder name, such as weekly-report"),
    // Every new task lists each skill's description, so one written here stays short.
    description: z.string().min(1).max(200).describe("One line: when to use it"),
    body: z.string().min(1).max(MAX_SKILL_TEXT).describe("The instructions, in Markdown"),
  }),
  gate: (a) => ({ kind: "always", summary: `skill_write: ${a.name}` }),
  async run(a, ctx) {
    const path = await ctx.services.skills.write(a);
    return { ok: true, output: `Wrote ${path}. Tasks list it from their next turn.` };
  },
});
