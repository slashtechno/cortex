// Boot stages builtin skills as pending proposals; a human still has to approve them.
import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const { seedBuiltinSkillProposals, BUILTIN_SKILLS } = await import("../../src/skills/defaults.ts");
const { approveSkill } = await import("../../src/skills/approve.ts");
const { db } = await import("../../src/db/client.ts");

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
    expect(row!.status).toBe("proposed");

    const proposedDir = join(process.env.CORTEX_DATA_DIR!, "skills-proposed");
    const indexTs = await readFile(join(proposedDir, name, "index.ts"), "utf-8");
    expect(indexTs.length).toBeGreaterThan(0);
  }
});

test("seedBuiltinSkillProposals is idempotent — leaves an existing row (of any status) alone", async () => {
  const name = BUILTIN_SKILLS[0];
  db.query("DELETE FROM skills WHERE name = ?").run(name);
  await seedBuiltinSkillProposals();
  await approveSkill(name);

  await seedBuiltinSkillProposals();

  expect(skillRow(name)!.status).toBe("approved");
});
