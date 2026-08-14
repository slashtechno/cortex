// Makes skill authoring agent-initiated (CHECKLIST.md section C: "ask for a
// new capability, the agent produces a pending proposal") instead of only
// reachable by hand-writing files under data/skills-proposed/. Safe/null
// capability: this only stages a proposal for human review (routes/skills.ts
// approve/reject) — it can't make the agent's own tools reachable by itself.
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
    "Propose a new skill (a durable tool the agent can use in future turns, once a human approves it). " +
    "Args: name (string, e.g. \"weather_lookup\"), files (object mapping relative file path to file " +
    "content — must include \"index.ts\" exporting TOOLS, an array of {name, description, inputSchema " +
    "(JSON Schema), capability (string or null), execute} — and REQUIRES = { secrets: [...] } if it " +
    "needs a vault secret via getSecret(). See EXTENDING.md for the full shape.",
  inputSchema: proposeSkillSchema,
  capability: null,
  execute: async (args: unknown) => {
    const { name, files } = proposeSkillSchema.parse(args);
    if (!files["index.ts"]) throw new Error('files must include "index.ts" exporting TOOLS');
    await proposeSkill(name, files);
    return { status: "proposed", name, note: "Awaiting human review/approval on the Skills page." };
  },
};
