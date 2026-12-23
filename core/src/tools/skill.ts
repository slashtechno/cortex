// Suggests a skill, saved as a row the user keeps or deletes; the box mounts kept skills read-only, so this is the agent's only way to add one.
import { z } from "zod";
import { NOT_RUN, SKILL_NAME, SKILL_NAME_RULE } from "@cortex/shared";
import { MAX_SKILL_TEXT, SkillRefused } from "../ports/skills.ts";
import { defineTool } from "./spec.ts";

export const skillWrite = defineTool({
  name: "skill_write",
  description: "Create or replace a skill: written instructions for recurring work, which tasks list by name and description once the user keeps it.",
  schema: z.object({
    name: z.string().regex(SKILL_NAME, SKILL_NAME_RULE).describe("Folder name, such as weekly-report"),
    // Every new task lists each skill's description, so one written here stays short.
    description: z.string().min(1).max(200).describe("One line: when to use it"),
    body: z.string().min(1).max(MAX_SKILL_TEXT).describe("The instructions, in Markdown"),
    files: z.record(z.string(), z.string().max(MAX_SKILL_TEXT)).optional().describe("Other text files by path in the skill's folder, such as scripts/report.sh"),
  }),
  gate: (a) => ({ kind: "suggest", summary: `skill_write: ${a.name}` }),
  async run(a, ctx) {
    try {
      ctx.services.skills.suggest(a, ctx.task.id);
    } catch (e) {
      if (e instanceof SkillRefused) return { ok: false, output: `${NOT_RUN} ${e.message}` };
      throw e;
    }
    return { ok: true, output: `Suggested skill ${a.name}. No task lists it until the user keeps it under Settings, Memory & skills; carry on.` };
  },
});
