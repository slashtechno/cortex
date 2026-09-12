// Skills Cortex itself ships and vouches for — pre-approved on first boot, never routed through
// the human propose→approve flow an agent-authored skill goes through. Reserved for genuinely
// reusable backbone capability (per the user's own framing: "if it's something that is a backbone
// of a variety of skills, consider shipping it built-in"), not a general escape hatch — anything
// an agent proposes still requires a human to click approve, same as always.
//
// Still full skills (not core TypeScript tools) precisely so they keep using the ordinary
// REQUIRES.secrets/getSecret() machinery — that mechanism is scoped to skill code via
// AsyncLocalStorage (see skills/context.ts), and there's no reason to open a second, parallel path
// for secret access just to let a tool live in app/src/tools/ instead of data/skills/.
export const DEFAULT_APPROVED_SKILLS = ["deliver_email_to_self"];

import { join } from "node:path";
import { stat } from "node:fs/promises";
import { db } from "../db/client.ts";
import { hashDirectory } from "./hash.ts";
import { importSkillModule } from "./registry.ts";
import { dataPath } from "../config/paths.ts";

const ACTIVE_DIR = dataPath("CORTEX_SKILLS_ACTIVE_DIR", "skills");

// Called once at boot (see index.ts). Idempotent: a name already present in `skills` (in any
// status — approved, deactivated, or even proposed if the user is mid-edit) is left alone, since
// by then it's the user's skill to manage, not Cortex's to silently re-seed over.
export async function seedDefaultSkills(): Promise<void> {
  for (const name of DEFAULT_APPROVED_SKILLS) {
    const dir = join(ACTIVE_DIR, name);
    const exists = await stat(dir).then(
      () => true,
      () => false
    );
    if (!exists) continue; // shipped skill missing from this install's data/skills — nothing to seed

    const row = db.query<{ name: string }, [string]>("SELECT name FROM skills WHERE name = ?").get(name);
    if (row) continue;

    // Read REQUIRES straight from the module — same source approveSkill trusts — so a shipped
    // skill that declares real secrets (IMAP_USER/IMAP_PASS) doesn't get seeded with an empty
    // required_secrets list that would make its own getSecret() calls refuse at runtime.
    const [dirHash, mod] = await Promise.all([hashDirectory(dir), importSkillModule(dir)]);
    const now = new Date().toISOString();
    db.query(
      `INSERT INTO skills (name, status, dir_hash, required_secrets, optional_secrets, proposed_at, approved_at)
       VALUES (?, 'approved', ?, ?, ?, ?, ?)`
    ).run(
      name,
      dirHash,
      JSON.stringify(mod.REQUIRES?.secrets ?? []),
      JSON.stringify(mod.REQUIRES?.optionalSecrets ?? []),
      now,
      now
    );
  }
}
