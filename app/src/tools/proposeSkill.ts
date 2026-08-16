// Makes skill authoring agent-initiated (CHECKLIST.md section C: "ask for a
// new capability, the agent produces a pending proposal") instead of only
// reachable by hand-writing files under data/skills-proposed/. Safe/null
// capability: this only stages a proposal for human review (routes/skills.ts
// approve/reject) — it can't make the agent's own tools reachable by itself.
import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { ToolDef } from "../run/loop.ts";
import { proposeSkill } from "../skills/propose.ts";

const proposeSkillSchema = z.object({
  name: z.string(),
  files: z.record(z.string(), z.string()),
});

export const proposeSkillTool: ToolDef = {
  name: "propose_skill",
  description:
    "Propose a new skill (a durable tool usable in future turns, once a human approves it). Args: name " +
    "(string, e.g. \"weather_lookup\"), files (object mapping relative path to content — must include " +
    "\"index.ts\" exporting TOOLS, an array of {name, description, inputSchema, capability, execute}, plus " +
    "REQUIRES = { secrets: [...], optionalSecrets: [...] } if it needs vault secrets — secrets via getSecret() " +
    "(throws if unset), optionalSecrets via getOptionalSecret() (returns undefined if unset). Call read_skill_guide first — " +
    "it returns the full authoring spec, including the exact inputSchema shape.",
  inputSchema: proposeSkillSchema,
  capability: null,
  execute: async (args: unknown) => {
    const { name, files } = proposeSkillSchema.parse(args);
    if (!files["index.ts"]) throw new Error('files must include "index.ts" exporting TOOLS');
    await proposeSkill(name, files);
    return { status: "proposed", name, note: "Awaiting human review/approval on the Skills page." };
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
  capability: null,
  execute: async () => {
    return await readFile(new URL("../../../EXTENDING.md", import.meta.url), "utf8");
  },
};
