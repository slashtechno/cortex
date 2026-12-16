// Suggests a skill. The box mounts skills read-only, so the agent adds one only through this tool, as a suggestion the user keeps.
import { z } from "zod";
import { SKILL_NAME, SKILL_NAME_RULE } from "@cortex/shared";
import { MAX_SKILL_TEXT } from "../ports/skills.ts";
import { defineTool } from "./spec.ts";

export const skillWrite = defineTool({
  name: "skill_write",
  description: "Create or replace a skill: written instructions for recurring work that every task lists by name and description once the user keeps it under Settings, Skills.",
  schema: z.object({
    name: z.string().regex(SKILL_NAME, SKILL_NAME_RULE).describe("Folder name, such as weekly-report"),
    // Every new task lists each skill's description, so one written here stays short.
    description: z.string().min(1).max(200).describe("One line: when to use it"),
    body: z.string().min(1).max(MAX_SKILL_TEXT).describe("The instructions, in Markdown"),
  }),
  gate: (a) => ({ kind: "suggest", summary: `skill_write: ${a.name}` }),
  async run(a, ctx) {
    const path = await ctx.services.skills.suggest(a);
    return { ok: true, output: `Suggested ${path}. Tasks list it once the user keeps it under Settings, Skills; carry on.` };
  },
});
