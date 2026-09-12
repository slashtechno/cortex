// Skills Cortex ships the actual source for (tracked in git, under app/builtin-skills/ — NOT the
// gitignored data/skills/ every other skill lives in), reserved for genuinely reusable capability
// several people would want as an opt-in toggle rather than something they author themselves (per
// the user's own framing: calendar reading and self-email delivery, both things "many people want
// their agents to have," both things some people will skip in favor of an MCP server instead).
//
// This does NOT auto-approve anything. A previous version of this file matched a skill by NAME
// against whatever happened to be sitting in the install's own data/skills/ directory and approved
// it sight-unseen at every boot — since that directory is gitignored and never shipped, the actual
// trust boundary reduced to "a directory happened to have this name," not "Cortex reviewed this
// code." Fixed: the source now ships in git (reviewable, versioned, diffable), and boot only
// stages it as a PENDING PROPOSAL — a human still has to open /skills and click approve, exactly
// the same review a skill an agent authored would get. Nothing here ever runs unapproved.
export const BUILTIN_SKILLS = ["deliver_email_to_self", "ics_calendar"];

import { readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { db } from "../db/client.ts";
import { proposeSkill } from "./propose.ts";

// This file's own location anchors the tracked source regardless of CORTEX_SKILLS_*_DIR (which
// point at a per-install data directory, not at this repo's own source tree) or of the process's
// cwd — same REPO_ROOT-anchoring trick config/paths.ts and db/migrate.ts already use.
const BUILTIN_SOURCE_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../builtin-skills");

// Called once at boot (see index.ts). Idempotent: a name already present in `skills` (in any
// status — proposed, approved, or deactivated) is left alone, since by then it's the user's own
// skill to manage, not Cortex's to silently re-stage over. A name whose row already exists on an
// install from before this file's rewrite (auto-approved under the old mechanism) simply keeps
// that approval — this doesn't retroactively revoke anything, it only changes how a NEW proposal
// gets created going forward.
export async function seedBuiltinSkillProposals(): Promise<void> {
  for (const name of BUILTIN_SKILLS) {
    const row = db.query<{ name: string }, [string]>("SELECT name FROM skills WHERE name = ?").get(name);
    if (row) continue;

    const dir = join(BUILTIN_SOURCE_DIR, name);
    const [indexTs, skillMd] = await Promise.all([
      readFile(join(dir, "index.ts"), "utf-8"),
      readFile(join(dir, "SKILL.md"), "utf-8"),
    ]);
    await proposeSkill(name, { "index.ts": indexTs, "SKILL.md": skillMd });
  }
}
