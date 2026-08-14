import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { db } from "../db/client.ts";
import { hashDirectory } from "./hash.ts";
import { assertSafeSkillName } from "./safeName.ts";

const PROPOSED_DIR = process.env.CORTEX_SKILLS_PROPOSED_DIR ?? "data/skills-proposed";

// Agent-authored writes land here, never directly in the approved skills
// directory — propose/review/approve is the whole point (see approve.ts).
export async function proposeSkill(name: string, files: Record<string, string>): Promise<void> {
  assertSafeSkillName(name);
  const dir = join(PROPOSED_DIR, name);
  for (const [relPath, content] of Object.entries(files)) {
    const full = join(dir, relPath);
    // Reject any per-file path that escapes the skill's own proposed
    // directory (e.g. "../../../app/src/db/client.ts") before writing.
    if (relative(dir, full).startsWith("..")) {
      throw new Error(`Invalid file path in proposed skill: ${JSON.stringify(relPath)}`);
    }
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, content, "utf-8");
  }

  const dirHash = await hashDirectory(dir);
  const now = new Date().toISOString();
  db.query(
    `INSERT INTO skills (name, status, dir_hash, required_secrets, proposed_at)
     VALUES (?, 'proposed', ?, '[]', ?)
     ON CONFLICT(name) DO UPDATE SET status='proposed', dir_hash=excluded.dir_hash, proposed_at=excluded.proposed_at`
  ).run(name, dirHash, now);
}

// Edit a pending proposal before approving it — the review UI's "fix this
// before I approve it" path, rather than reject-and-ask-the-agent-to-retry.
// Full replace, not a patch: the given files become the WHOLE proposed
// directory, so a file dropped from the edit form is actually removed, not
// left behind stale. Guarded to proposed-only so this can't be used to
// silently reset an approved/deactivated skill back to 'proposed'.
export async function editPendingSkill(name: string, files: Record<string, string>): Promise<void> {
  assertSafeSkillName(name);
  const row = db.query<{ status: string }, [string]>("SELECT status FROM skills WHERE name = ?").get(name);
  if (!row || row.status !== "proposed") throw new Error(`Skill "${name}" is not a pending proposal`);

  await rm(join(PROPOSED_DIR, name), { recursive: true, force: true });
  await proposeSkill(name, files);
}
