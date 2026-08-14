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

// Reject WITH a reason, recorded to skill_rejections for later reference —
// distinct from deletePendingSkill below, which is silent and keeps no
// trace. Use this when the reason matters to whoever re-proposes the skill.
export async function rejectSkill(name: string, reason?: string): Promise<void> {
  assertSafeSkillName(name);
  db.query("INSERT INTO skill_rejections (name, reason, rejected_at) VALUES (?, ?, ?)").run(
    name,
    reason ?? null,
    new Date().toISOString()
  );
  await rm(join(PROPOSED_DIR, name), { recursive: true, force: true });
  db.query("DELETE FROM skills WHERE name = ? AND status = 'proposed'").run(name);
}

// Outright delete of a pending proposal — no reason, no history. For a
// proposal that's simply unwanted (duplicate, abandoned, wrong direction),
// where recording a rejection reason would just be noise.
export async function deletePendingSkill(name: string): Promise<void> {
  assertSafeSkillName(name);
  await rm(join(PROPOSED_DIR, name), { recursive: true, force: true });
  db.query("DELETE FROM skills WHERE name = ? AND status = 'proposed'").run(name);
}

// Turns off an approved skill without losing its approval record — the
// directory and dir_hash stay put under ACTIVE_DIR, loadAllApprovedSkills
// (registry.ts) just stops selecting it since it filters on status =
// 'approved'. Reversible via reactivateSkill, unlike reject/delete which
// both require re-proposing from scratch.
export async function deactivateSkill(name: string): Promise<void> {
  assertSafeSkillName(name);
  const result = db.query("UPDATE skills SET status='deactivated' WHERE name = ? AND status = 'approved'").run(name);
  if (result.changes === 0) throw new Error(`Skill "${name}" is not approved`);
}

// Re-enables a deactivated skill — but re-verifies the on-disk hash first,
// same distrust-by-default posture as approveSkill/registry.ts's load-time
// check: a skill sitting deactivated is still a place a hand-edit could have
// landed unnoticed, so reactivating re-proves nothing changed rather than
// re-trusting the hash recorded back when it was first approved.
export async function reactivateSkill(name: string): Promise<void> {
  assertSafeSkillName(name);
  const row = db
    .query<{ dir_hash: string }, [string]>("SELECT dir_hash FROM skills WHERE name = ? AND status = 'deactivated'")
    .get(name);
  if (!row) throw new Error(`Skill "${name}" is not deactivated`);

  const liveHash = await hashDirectory(join(ACTIVE_DIR, name));
  if (liveHash !== row.dir_hash) {
    throw new Error(
      `Skill "${name}" failed integrity check on reactivation — on-disk content doesn't match the hash recorded at approval. Refusing to reactivate.`
    );
  }
  db.query("UPDATE skills SET status='approved' WHERE name = ?").run(name);
}
