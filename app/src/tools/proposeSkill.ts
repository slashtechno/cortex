// Lets the agent stage a skill proposal. trust: "sandboxed" because it only writes a proposal
// that a human must approve before any of its tools become reachable.
import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { ToolDef } from "../run/toolDef.ts";
import { proposeSkill } from "../skills/propose.ts";
import { readSkillFiles } from "../skills/readFiles.ts";
import { assertSafeSkillName } from "../skills/safeName.ts";
import { getSkillStatus } from "../skills/status.ts";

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

// propose_skill replaces the whole file set, so an update starts from the skill's current files.
// Works for any status; approved and deactivated skills share one directory.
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
    const status = getSkillStatus(name);
    if (!status) throw new Error(`Skill "${name}" does not exist`);
    return await readSkillFiles(name, status === "proposed" ? "proposed" : "approved");
  },
};

// Serves the skill-authoring spec from the repo on disk, which `app` has and `exec` does not.
export const readSkillGuideTool: ToolDef = {
  name: "read_skill_guide",
  description: "Read the full skill-authoring spec (docs/extending.md) — tool shape, secrets, examples.",
  inputSchema: z.object({}),
  trust: "sandboxed",
  execute: async () => {
    return await readFile(new URL("../../../docs/extending.md", import.meta.url), "utf8");
  },
};
