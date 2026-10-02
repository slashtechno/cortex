import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { proposeSkill } from "./propose.ts";
import { getSkillStatus } from "./status.ts";
import { readDirFiles } from "./readFiles.ts";

// Skills whose source ships in git under app/builtin-skills/. Boot only stages them as pending
// proposals; a human still reviews and approves each one in /skills. Nothing here runs unapproved.
export const BUILTIN_SKILLS = ["deliver_email_to_self", "ics_calendar"];

// Anchored to this file, independent of CORTEX_SKILLS_*_DIR (a per-install data directory) and cwd.
const BUILTIN_SOURCE_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../builtin-skills");

// Called once at boot. A name already in `skills` (any status) is left alone: it is the user's skill to manage.
export async function seedBuiltinSkillProposals(): Promise<void> {
  for (const name of BUILTIN_SKILLS) {
    if (getSkillStatus(name)) continue;

    await proposeSkill(name, await readDirFiles(join(BUILTIN_SOURCE_DIR, name)));
  }
}
