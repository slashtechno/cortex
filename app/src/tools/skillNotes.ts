import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { ToolDef } from "../run/toolDef.ts";
import { assertSafeSkillName } from "../skills/safeName.ts";
import { requireSkillStatus } from "../skills/status.ts";
import { dataPath } from "../config/paths.ts";

const ACTIVE_DIR = dataPath("CORTEX_SKILLS_ACTIVE_DIR", "skills");

const readSkillNotesSchema = z.object({
  name: z.string().describe("The skill's name, e.g. \"morning_summary\"."),
});

// Reads a skill's SKILL.md on demand; skills/registry.ts's loadSkill() adds a pointer to this tool
// onto the descriptions of a skill's tools.
export const readSkillNotesTool: ToolDef = {
  name: "read_skill_notes",
  description:
    "Read an approved skill's SKILL.md — usage notes beyond what its tool descriptions already say (when to " +
    "use it, nuances, examples). Call this when a skill's tool descriptions alone don't cover what you need.",
  inputSchema: readSkillNotesSchema,
  trust: "sandboxed",
  execute: async (args: unknown) => {
    const { name } = readSkillNotesSchema.parse(args);
    assertSafeSkillName(name);
    requireSkillStatus(name, "approved");
    try {
      return await readFile(join(ACTIVE_DIR, name, "SKILL.md"), "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        throw new Error(`Skill "${name}" has no SKILL.md`);
      }
      throw err;
    }
  },
};
