import { cp, rm } from "node:fs/promises";
import { join } from "node:path";
import { asSchema } from "ai";
import { db } from "../db/client.ts";
import { hashDirectory } from "./hash.ts";
import { importSkillModule } from "./registry.ts";
import { assertSafeSkillName } from "./safeName.ts";
import { assertNotReservedSecretKey } from "./getSecret.ts";
import { readSkillFiles } from "./readFiles.ts";
import { writeSkillFiles } from "./propose.ts";
import { ACTIVE_DIR, PROPOSED_DIR } from "./paths.ts";
import { requireSkillStatus } from "./status.ts";

// Every path that can make a skill loadable again (approval, or an edit whose new hash
// reactivateSkill trusts) validates first, so a broken skill is rejected at save, not at load.
async function validateSkillModule(dir: string, name: string) {
  const mod = await importSkillModule(dir);
  const requiredSecrets = mod.REQUIRES?.secrets ?? [];
  const optionalSecrets = mod.REQUIRES?.optionalSecrets ?? [];
  const hosts = mod.REQUIRES?.hosts ?? []; // informational, not validated
  requiredSecrets.forEach(assertNotReservedSecretKey);
  optionalSecrets.forEach(assertNotReservedSecretKey);
  const overlap = requiredSecrets.filter((s) => optionalSecrets.includes(s));
  if (overlap.length > 0) {
    throw new Error(
      `Skill "${name}" declares ${overlap.map((s) => `"${s}"`).join(", ")} in both REQUIRES.secrets and REQUIRES.optionalSecrets — pick one.`
    );
  }

  // Same conversion the run loop uses, so a schema that would crash a session is rejected here.
  for (const t of mod.TOOLS) {
    try {
      asSchema(t.inputSchema);
    } catch (e) {
      throw new Error(`Skill "${name}" tool "${t.name}" has an invalid inputSchema: ${(e as Error).message}`);
    }
  }
  return { requiredSecrets, optionalSecrets, hosts };
}

// Recomputes the hash instead of trusting the one recorded at propose time, which proves nothing
// changed between review and approval.
export async function approveSkill(name: string): Promise<void> {
  assertSafeSkillName(name);
  const proposedDir = join(PROPOSED_DIR, name);
  const activeDir = join(ACTIVE_DIR, name);

  const [dirHash, { requiredSecrets, optionalSecrets, hosts }] = await Promise.all([
    hashDirectory(proposedDir),
    validateSkillModule(proposedDir, name),
  ]);

  // rm before cp: cp merges into an existing directory, so a stale file from an earlier approval
  // would survive and break the match with dirHash.
  await rm(activeDir, { recursive: true, force: true });
  await cp(proposedDir, activeDir, { recursive: true });
  await rm(proposedDir, { recursive: true, force: true });

  const now = new Date().toISOString();
  db.query(
    `UPDATE skills SET status='approved', dir_hash=?, required_secrets=?, optional_secrets=?, hosts=?, approved_at=? WHERE name=?`
  ).run(dirHash, JSON.stringify(requiredSecrets), JSON.stringify(optionalSecrets), JSON.stringify(hosts), now, name);
}

// Rejects a pending proposal. No history is kept.
export async function deletePendingSkill(name: string): Promise<void> {
  assertSafeSkillName(name);
  await rm(join(PROPOSED_DIR, name), { recursive: true, force: true });
  db.query("DELETE FROM skills WHERE name = ? AND status = 'proposed'").run(name);
}

// Directory and dir_hash stay; reversible via reactivateSkill.
export async function deactivateSkill(name: string): Promise<void> {
  assertSafeSkillName(name);
  const result = db.query("UPDATE skills SET status='deactivated' WHERE name = ? AND status = 'approved'").run(name);
  if (result.changes === 0) throw new Error(`Skill "${name}" is not approved`);
}

// Full replace, not a patch. Deactivated skills are not loaded, so editing one cannot reach a live
// run. The new content is staged under PROPOSED_DIR and validated before the live directory is
// touched, so a rejected edit leaves files and dir_hash consistent. The recomputed dir_hash is
// what reactivateSkill later verifies.
export async function editDeactivatedSkill(name: string, files: Record<string, string>): Promise<void> {
  assertSafeSkillName(name);
  requireSkillStatus(name, "deactivated");

  const stagingDir = join(PROPOSED_DIR, `__edit__${name}`);
  await rm(stagingDir, { recursive: true, force: true });
  try {
    await writeSkillFiles(stagingDir, files);
    await validateSkillModule(stagingDir, name);
    const dirHash = await hashDirectory(stagingDir);

    const activeDir = join(ACTIVE_DIR, name);
    await rm(activeDir, { recursive: true, force: true });
    await cp(stagingDir, activeDir, { recursive: true });
    db.query("UPDATE skills SET dir_hash=? WHERE name=?").run(dirHash, name);
  } finally {
    await rm(stagingDir, { recursive: true, force: true });
  }
}

// Permanent delete, only for deactivated skills: deactivating first is the confirmation step.
export async function deleteDeactivatedSkill(name: string): Promise<void> {
  assertSafeSkillName(name);
  requireSkillStatus(name, "deactivated");

  // Directory first: a failed rm then leaves a row, whereas leftover files would be merged into by
  // a later approval's cp and break its dirHash match.
  await rm(join(ACTIVE_DIR, name), { recursive: true, force: true });
  db.query("DELETE FROM skills WHERE name = ? AND status = 'deactivated'").run(name);
}

// Re-verifies the on-disk hash: a deactivated skill is still a place a hand-edit could land.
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

// Re-approves the current on-disk files of an approved skill that no longer matches its recorded
// hash (see list.ts's integrityOk): deactivate, re-hash through an edit, reactivate.
export async function repairSkillIntegrity(name: string): Promise<void> {
  assertSafeSkillName(name);
  requireSkillStatus(name, "approved");

  const files = await readSkillFiles(name, "approved");
  await deactivateSkill(name);
  // Stays deactivated if the edit throws (e.g. a broken inputSchema), instead of "approved" yet unloadable.
  await editDeactivatedSkill(name, files);
  await reactivateSkill(name);
}
