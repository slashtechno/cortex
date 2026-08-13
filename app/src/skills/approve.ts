import { cp, rm } from "node:fs/promises";
import { join } from "node:path";
import { db } from "../db/client.ts";
import { hashDirectory } from "./hash.ts";
import { importSkillModule } from "./registry.ts";
import { assertSafeSkillName } from "./safeName.ts";

const PROPOSED_DIR = process.env.CORTEX_SKILLS_PROPOSED_DIR ?? "data/skills-proposed";
const ACTIVE_DIR = process.env.CORTEX_SKILLS_ACTIVE_DIR ?? "data/skills";

// Promotes a proposed skill: recompute the hash (never trust the one
// recorded at propose time — that's what proves nothing changed between
// review and approval), read its declared REQUIRES.secrets, move it into the
// approved directory, and record the tree hash that load-time integrity
// checking (registry.ts) will verify against on every subsequent boot.
export async function approveSkill(name: string): Promise<void> {
  assertSafeSkillName(name);
  const proposedDir = join(PROPOSED_DIR, name);
  const activeDir = join(ACTIVE_DIR, name);

  const dirHash = await hashDirectory(proposedDir);
  const mod = await importSkillModule(proposedDir);
  const requiredSecrets = mod.REQUIRES?.secrets ?? [];

  await cp(proposedDir, activeDir, { recursive: true });
  await rm(proposedDir, { recursive: true, force: true });

  const now = new Date().toISOString();
  db.query(
    `UPDATE skills SET status='approved', dir_hash=?, required_secrets=?, approved_at=? WHERE name=?`
  ).run(dirHash, JSON.stringify(requiredSecrets), now, name);
}

export async function rejectSkill(name: string): Promise<void> {
  assertSafeSkillName(name);
  await rm(join(PROPOSED_DIR, name), { recursive: true, force: true });
  db.query("DELETE FROM skills WHERE name = ? AND status = 'proposed'").run(name);
}
