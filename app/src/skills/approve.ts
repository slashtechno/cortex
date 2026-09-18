import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { asSchema } from "ai";
import { db } from "../db/client.ts";
import { hashDirectory } from "./hash.ts";
import { importSkillModule } from "./registry.ts";
import { assertSafeSkillName } from "./safeName.ts";
import { assertNotReservedSecretKey } from "./getSecret.ts";
import { readSkillFiles } from "./readFiles.ts";
import { dataPath } from "../config/paths.ts";

const PROPOSED_DIR = dataPath("CORTEX_SKILLS_PROPOSED_DIR", "skills-proposed");
const ACTIVE_DIR = dataPath("CORTEX_SKILLS_ACTIVE_DIR", "skills");

// Shared by approveSkill and editDeactivatedSkill — any path that can leave a skill
// loadable again (approval, or an edit that recomputes the hash reactivateSkill trusts)
// has to run this first, or a broken inputSchema surfaces as a crash at load time
// instead of a rejected save.
async function validateSkillModule(dir: string, name: string) {
  const mod = await importSkillModule(dir);
  const requiredSecrets = mod.REQUIRES?.secrets ?? [];
  const optionalSecrets = mod.REQUIRES?.optionalSecrets ?? [];
  const hosts = mod.REQUIRES?.hosts ?? []; // informational only — no validation, see registry.ts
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
  return { requiredSecrets, optionalSecrets, hosts };
}

// Recomputes the hash rather than trusting the one recorded at propose time —
// that's what proves nothing changed between review and approval.
export async function approveSkill(name: string): Promise<void> {
  assertSafeSkillName(name);
  const proposedDir = join(PROPOSED_DIR, name);
  const activeDir = join(ACTIVE_DIR, name);

  const [dirHash, { requiredSecrets, optionalSecrets, hosts }] = await Promise.all([
    hashDirectory(proposedDir),
    validateSkillModule(proposedDir, name),
  ]);

  // rm before cp: cp(..., {recursive:true}) MERGES into an existing directory rather than
  // replacing it, so a stale file left over from a previous approval of this same name would
  // survive alongside the new ones — on-disk contents would then no longer match dirHash,
  // which was computed over proposedDir alone.
  await rm(activeDir, { recursive: true, force: true });
  await cp(proposedDir, activeDir, { recursive: true });
  await rm(proposedDir, { recursive: true, force: true });

  const now = new Date().toISOString();
  db.query(
    `UPDATE skills SET status='approved', dir_hash=?, required_secrets=?, optional_secrets=?, hosts=?, approved_at=? WHERE name=?`
  ).run(dirHash, JSON.stringify(requiredSecrets), JSON.stringify(optionalSecrets), JSON.stringify(hosts), now, name);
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
//
// Staged under PROPOSED_DIR and validated there BEFORE touching the live directory: writing
// straight into activeDir and validating after would leave broken content on disk with the DB
// still holding the old (valid) dir_hash on a rejected edit — a mismatch that fails the next
// reactivateSkill's integrity check instead of just failing this save.
export async function editDeactivatedSkill(name: string, files: Record<string, string>): Promise<void> {
  assertSafeSkillName(name);
  const row = db.query<{ status: string }, [string]>("SELECT status FROM skills WHERE name = ?").get(name);
  if (!row || row.status !== "deactivated") throw new Error(`Skill "${name}" is not deactivated`);

  const stagingDir = join(PROPOSED_DIR, `__edit__${name}`);
  await rm(stagingDir, { recursive: true, force: true });
  try {
    for (const [relPath, content] of Object.entries(files)) {
      const full = join(stagingDir, relPath);
      if (relative(stagingDir, full).startsWith("..")) {
        throw new Error(`Invalid file path in skill: ${JSON.stringify(relPath)}`);
      }
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, content, "utf-8");
    }
    // Same validation approveSkill runs — recomputing dir_hash below is what makes this edit
    // reactivatable, so a broken inputSchema has to be caught here, not left to crash at load time.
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

// Permanent delete, only for skills already taken off the load path — deactivate first
// is the confirmation step, same as reject/delete is proposed-only. No history kept,
// matching deletePendingSkill's reasoning.
export async function deleteDeactivatedSkill(name: string): Promise<void> {
  assertSafeSkillName(name);
  const row = db.query<{ status: string }, [string]>("SELECT status FROM skills WHERE name = ?").get(name);
  if (!row || row.status !== "deactivated") throw new Error(`Skill "${name}" is not deactivated`);

  // Directory removed before the row: if rm fails partway, a later re-approval of the same
  // name would otherwise find leftover files, cp(...,{recursive:true}) MERGE into them, and
  // approveSkill's freshly-computed dirHash would stop matching on-disk content. Losing the DB
  // row while files remain (the opposite failure) just means listSkills() won't show a skill
  // that's still on disk — recoverable by re-approving the same name — not silent corruption.
  await rm(join(ACTIVE_DIR, name), { recursive: true, force: true });
  db.query("DELETE FROM skills WHERE name = ? AND status = 'deactivated'").run(name);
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

// One-click fix for a skill whose on-disk files no longer match what was approved — status still
// reads "approved", but registry.ts's loadSkill() refuses to load it (see list.ts's
// integrityOk). The only route back to loadable is deactivate → re-approve the CURRENT files →
// reactivate; this does all three as one call instead of asking the user to click through them,
// since from their side there's no edit to make — the content on disk is already what they want,
// it just needs to be re-hashed and re-approved as itself.
export async function repairSkillIntegrity(name: string): Promise<void> {
  assertSafeSkillName(name);
  const row = db.query<{ status: string }, [string]>("SELECT status FROM skills WHERE name = ?").get(name);
  if (!row || row.status !== "approved") throw new Error(`Skill "${name}" is not approved`);

  const files = await readSkillFiles(name, "approved");
  await deactivateSkill(name);
  // Left deactivated (not re-approved) if this throws — e.g. the current on-disk content itself
  // has a broken inputSchema — rather than silently staying "approved" while still unloadable.
  await editDeactivatedSkill(name, files);
  await reactivateSkill(name);
}
