// Regression for a real bug the user caught by inspection: an earlier version of
// skills/defaults.ts matched a skill by NAME against whatever was already sitting in the
// (gitignored, never-shipped) data/skills/ directory and auto-approved it at every boot with no
// human review — the trust boundary reduced to "a directory happened to have this name," not
// "Cortex reviewed this code." Fixed: builtin skill source now ships in git (app/builtin-skills/)
// and boot only stages it as a pending PROPOSAL via the ordinary proposeSkill() path — a human
// still has to click approve on /skills before either one ever runs.
import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const { seedBuiltinSkillProposals, BUILTIN_SKILLS } = await import("../src/skills/defaults.ts");
const { approveSkill } = await import("../src/skills/approve.ts");
const { db } = await import("../src/db/client.ts");

function skillRow(name: string) {
  return db
    .query<{ status: string }, [string]>("SELECT status FROM skills WHERE name = ?")
    .get(name);
}

test("seedBuiltinSkillProposals stages builtin skills as pending proposals, never auto-approved", async () => {
  db.query("DELETE FROM skills WHERE name IN (?, ?)").run(BUILTIN_SKILLS[0], BUILTIN_SKILLS[1]);

  await seedBuiltinSkillProposals();

  for (const name of BUILTIN_SKILLS) {
    const row = skillRow(name);
    expect(row).not.toBeNull();
    expect(row!.status).toBe("proposed"); // never "approved" — a human must still click approve

    const proposedDir = process.env.CORTEX_SKILLS_PROPOSED_DIR!;
    const indexTs = await readFile(join(proposedDir, name, "index.ts"), "utf-8");
    expect(indexTs.length).toBeGreaterThan(0);
  }
});

test("seedBuiltinSkillProposals is idempotent — leaves an existing row (of any status) alone", async () => {
  const name = BUILTIN_SKILLS[0];
  db.query("DELETE FROM skills WHERE name = ?").run(name);
  await seedBuiltinSkillProposals();
  await approveSkill(name); // simulate the human actually reviewing and approving it

  await seedBuiltinSkillProposals(); // a later boot must not re-propose over an approved skill

  expect(skillRow(name)!.status).toBe("approved");
});
