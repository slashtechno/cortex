import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { ToolDef } from "../run/loop.ts";
import { db } from "../db/client.ts";
import { assertSafeSkillName } from "../skills/safeName.ts";
import { repoPath } from "../config/paths.ts";

const ACTIVE_DIR = process.env.CORTEX_SKILLS_ACTIVE_DIR ?? repoPath("data/skills");

const readSkillNotesSchema = z.object({
  name: z.string().describe("The skill's name, e.g. \"morning_summary\"."),
});

// The "activation" half of a skill's progressive disclosure: each tool's
// description (always in context) is the "discovery" half, and registry.ts's
// loadSkill() appends a pointer to this tool onto that description whenever
// the skill has a SKILL.md, so the agent knows to call it for more.
export const readSkillNotesTool: ToolDef = {
  name: "read_skill_notes",
  description:
    "Read an approved skill's SKILL.md — usage notes beyond what its tool descriptions already say (when to " +
    "use it, nuances, examples). Call this when a skill's tool descriptions alone don't cover what you need.",
  inputSchema: readSkillNotesSchema,
  capability: null,
  execute: async (args: unknown) => {
    const { name } = readSkillNotesSchema.parse(args);
    assertSafeSkillName(name);
    const row = db.query("SELECT 1 FROM skills WHERE name = ? AND status = 'approved'").get(name);
    if (!row) throw new Error(`Skill "${name}" is not approved`);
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
