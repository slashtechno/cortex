// One-time cutover script, run once against a copy of the live data/ directory (see
// claude-plans/twinkling-splashing-barto.md's "Data continuity" section) — NOT a boot-time
// mechanism. The old system's skills.dir_hash/status records don't carry across the schema
// rewrite (the plan's explicit call: re-approve skills fresh under the new tier model rather than
// import old approval records), so any skill directory already sitting in data/skills/ with no
// matching `skills` table row — the case for every pre-rewrite install — needs one of these before
// loadAllApprovedSkills() will ever pick it up.
//
// Distinct from skills/defaults.ts's BUILTIN_SKILLS: that list is for skills Cortex ships the
// actual source for in git and stages as a pending proposal at boot — still requires a human to
// click approve, never auto-approved. This script is for skills a *specific* install already had
// approved under the old schema — re-approving them here is standing in for a human re-clicking
// approve on content they already reviewed once, not a new trust decision, and does NOT apply to
// newly agent-proposed skills, which still go through the ordinary review flow.
//
// Usage: bun run scripts/reapprove-existing-skills.ts
import { readdir } from "node:fs/promises";
import { db } from "../app/src/db/client.ts";
import { hashDirectory } from "../app/src/skills/hash.ts";
import { importSkillModule } from "../app/src/skills/registry.ts";
import { dataPath } from "../app/src/config/paths.ts";

const ACTIVE_DIR = dataPath("CORTEX_SKILLS_ACTIVE_DIR", "skills");

async function main() {
  const entries = await readdir(ACTIVE_DIR, { withFileTypes: true }).catch(() => []);
  const names = entries.filter((e) => e.isDirectory()).map((e) => e.name);

  let approved = 0;
  for (const name of names) {
    const row = db.query<{ name: string }, [string]>("SELECT name FROM skills WHERE name = ?").get(name);
    if (row) {
      console.log(`skip "${name}" — already has a skills table row`);
      continue;
    }

    const dir = `${ACTIVE_DIR}/${name}`;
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
    console.log(`approved "${name}" (dir_hash ${dirHash.slice(0, 12)}…)`);
    approved++;
  }
  console.log(`Done: ${approved} skill(s) re-approved, ${names.length - approved} already had a row.`);
}

await main();
