// Makes skill authoring agent-initiated (CHECKLIST.md section C: "ask for a
// new capability, the agent produces a pending proposal") instead of only
// reachable by hand-writing files under data/skills-proposed/. Itself
// trust: "sandboxed" — this only stages a proposal for human review
// (routes/skills.ts approve/reject) — it can't make the agent's own tools
// reachable by itself.
import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { ToolDef } from "../run/loop.ts";
import { proposeSkill } from "../skills/propose.ts";
import { readSkillFiles } from "../skills/readFiles.ts";
import { assertSafeSkillName } from "../skills/safeName.ts";
import { db } from "../db/client.ts";

const proposeSkillSchema = z.object({
  name: z.string(),
  files: z.record(z.string(), z.string()),
});

export const proposeSkillTool: ToolDef = {
  name: "propose_skill",
  description:
    "Propose a new skill, or an update to an existing one (calling this again with an existing skill's name " +
    "replaces its whole file set and sends it back for human re-approval — a durable tool usable in future " +
    "turns, once approved). Args: name (string, e.g. \"weather_lookup\"), files (object mapping relative path " +
    "to content — must include \"index.ts\" exporting TOOLS, an array of {name, description, inputSchema, " +
    "trust: \"sandboxed\" | \"egress\", execute}, plus REQUIRES = { secrets: [...], optionalSecrets: [...] } " +
    "if it needs vault secrets — secrets via getSecret() (throws if unset), optionalSecrets via getOptionalSecret() (returns " +
    "undefined if unset). Call read_skill_guide first — it returns the full authoring spec, including the " +
    "exact inputSchema shape. Updating an existing skill? Call read_skill_files first — files is a full " +
    "replace, not a patch, so any file you don't include is dropped.",
  inputSchema: proposeSkillSchema,
  trust: "sandboxed",
  execute: async (args: unknown) => {
    const { name, files } = proposeSkillSchema.parse(args);
    if (!files["index.ts"]) throw new Error('files must include "index.ts" exporting TOOLS');
    await proposeSkill(name, files);
    return { status: "proposed", name, note: "Awaiting human review/approval on the Skills page." };
  },
};

const readSkillFilesSchema = z.object({
  name: z.string().describe("The skill's name, e.g. \"weather_lookup\"."),
});

// Lets an agent (especially in a fresh session with no memory of the original code) see an
// existing skill's current files before proposing an update — propose_skill's `files` replaces
// the whole set, so working from a guess instead of the real content risks silently dropping
// files. Works for any status (proposed/approved/deactivated) — approved and deactivated share
// one on-disk directory (see readFiles.ts), so status only decides which of the two dirs to read.
export const readSkillFilesTool: ToolDef = {
  name: "read_skill_files",
  description:
    "Read every file (relative path -> content) of an existing skill, proposed or approved/deactivated. Use " +
    "before propose_skill to update a skill, since that call replaces the whole file set.",
  inputSchema: readSkillFilesSchema,
  trust: "sandboxed",
  execute: async (args: unknown) => {
    const { name } = readSkillFilesSchema.parse(args);
    assertSafeSkillName(name);
    const row = db.query<{ status: string }, [string]>("SELECT status FROM skills WHERE name = ?").get(name);
    if (!row) throw new Error(`Skill "${name}" does not exist`);
    // Deactivated skills' files live in the same directory approved ones do (see readFiles.ts).
    return await readSkillFiles(name, row.status === "proposed" ? "proposed" : "approved");
  },
};

// Serves EXTENDING.md's live content — the one source of truth for skill authoring —
// instead of duplicating its examples into this tool's own description, which would
// drift out of sync the next time the spec changes. `app` (unlike `exec`) has this
// repo on disk, so this is the only place an agent can actually reach the doc from.
export const readSkillGuideTool: ToolDef = {
  name: "read_skill_guide",
  description: "Read the full skill-authoring spec (EXTENDING.md) — tool shape, secrets, examples.",
  inputSchema: z.object({}),
  trust: "sandboxed",
  execute: async () => {
    return await readFile(new URL("../../../EXTENDING.md", import.meta.url), "utf8");
  },
};
