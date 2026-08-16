import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { asSchema } from "ai";
import { db } from "../db/client.ts";
import { hashDirectory } from "./hash.ts";
import { importSkillModule } from "./registry.ts";
import { assertSafeSkillName } from "./safeName.ts";
import { assertNotReservedSecretKey } from "./getSecret.ts";

const PROPOSED_DIR = process.env.CORTEX_SKILLS_PROPOSED_DIR ?? "data/skills-proposed";
const ACTIVE_DIR = process.env.CORTEX_SKILLS_ACTIVE_DIR ?? "data/skills";

// Recomputes the hash rather than trusting the one recorded at propose time —
// that's what proves nothing changed between review and approval.
export async function approveSkill(name: string): Promise<void> {
  assertSafeSkillName(name);
  const proposedDir = join(PROPOSED_DIR, name);
  const activeDir = join(ACTIVE_DIR, name);

  const [dirHash, mod] = await Promise.all([hashDirectory(proposedDir), importSkillModule(proposedDir)]);
  const requiredSecrets = mod.REQUIRES?.secrets ?? [];
  const optionalSecrets = mod.REQUIRES?.optionalSecrets ?? [];
  requiredSecrets.forEach(assertNotReservedSecretKey);
  optionalSecrets.forEach(assertNotReservedSecretKey);
  const overlap = requiredSecrets.filter((s) => optionalSecrets.includes(s));
  if (overlap.length > 0) {
    throw new Error(
      `Skill "${name}" declares ${overlap.map((s) => `"${s}"`).join(", ")} in both REQUIRES.secrets and REQUIRES.optionalSecrets — pick one.`
    );
  }

  // Runs each tool's inputSchema through the same conversion the run loop uses
  // (ai's asSchema) so a schema that would crash a live session — e.g. a plain
  // JSON Schema object instead of a Zod schema — is rejected here instead.
  for (const t of mod.TOOLS) {
    try {
      asSchema(t.inputSchema);
    } catch (e) {
      throw new Error(`Skill "${name}" tool "${t.name}" has an invalid inputSchema: ${(e as Error).message}`);
    }
  }

  await cp(proposedDir, activeDir, { recursive: true });
  await rm(proposedDir, { recursive: true, force: true });

  const now = new Date().toISOString();
  db.query(
    `UPDATE skills SET status='approved', dir_hash=?, required_secrets=?, optional_secrets=?, approved_at=? WHERE name=?`
  ).run(dirHash, JSON.stringify(requiredSecrets), JSON.stringify(optionalSecrets), now, name);
}

// Rejects/deletes a pending proposal. No history is kept — this is a
// single-user personal app, not a team tool where "who rejected what and
// why" needs an audit trail.
export async function deletePendingSkill(name: string): Promise<void> {
  assertSafeSkillName(name);
  await rm(join(PROPOSED_DIR, name), { recursive: true, force: true });
  db.query("DELETE FROM skills WHERE name = ? AND status = 'proposed'").run(name);
}

// Directory and dir_hash stay put; loadAllApprovedSkills just stops selecting it.
// Reversible via reactivateSkill, unlike reject/delete.
export async function deactivateSkill(name: string): Promise<void> {
  assertSafeSkillName(name);
  const result = db.query("UPDATE skills SET status='deactivated' WHERE name = ? AND status = 'approved'").run(name);
  if (result.changes === 0) throw new Error(`Skill "${name}" is not approved`);
}

// Deactivated skills aren't loaded (loadAllApprovedSkills only selects status='approved'),
// so hand-editing one in place can't reach a live run — same "review before it's live"
// reasoning that gates edits to proposed skills. Full replace, not a patch, matching
// editPendingSkill. Recomputes dir_hash so a later reactivateSkill's integrity check
// verifies against the new content, not what was approved originally.
export async function editDeactivatedSkill(name: string, files: Record<string, string>): Promise<void> {
  assertSafeSkillName(name);
  const row = db.query<{ status: string }, [string]>("SELECT status FROM skills WHERE name = ?").get(name);
  if (!row || row.status !== "deactivated") throw new Error(`Skill "${name}" is not deactivated`);

  const dir = join(ACTIVE_DIR, name);
  await rm(dir, { recursive: true, force: true });
  for (const [relPath, content] of Object.entries(files)) {
    const full = join(dir, relPath);
    if (relative(dir, full).startsWith("..")) {
      throw new Error(`Invalid file path in skill: ${JSON.stringify(relPath)}`);
    }
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, content, "utf-8");
  }
  const dirHash = await hashDirectory(dir);
  db.query("UPDATE skills SET dir_hash=? WHERE name=?").run(dirHash, name);
}

// Permanent delete, only for skills already taken off the load path — deactivate first
// is the confirmation step, same as reject/delete is proposed-only. No history kept,
// matching deletePendingSkill's reasoning.
export async function deleteDeactivatedSkill(name: string): Promise<void> {
  assertSafeSkillName(name);
  const result = db.query("DELETE FROM skills WHERE name = ? AND status = 'deactivated'").run(name);
  if (result.changes === 0) throw new Error(`Skill "${name}" is not deactivated`);
  await rm(join(ACTIVE_DIR, name), { recursive: true, force: true });
}

// Re-verifies the on-disk hash rather than trusting the one recorded at approval —
// a deactivated skill is still a place a hand-edit could land unnoticed.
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
