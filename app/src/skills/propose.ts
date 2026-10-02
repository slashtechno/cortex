import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { db } from "../db/client.ts";
import { confineToDir } from "../lib/confine.ts";
import { hashDirectory } from "./hash.ts";
import { PROPOSED_DIR } from "./paths.ts";
import { assertSafeSkillName } from "./safeName.ts";
import { requireSkillStatus } from "./status.ts";

// Writes `files` (relative path -> content) under `dir`, rejecting any path that escapes it.
export async function writeSkillFiles(dir: string, files: Record<string, string>): Promise<void> {
  await mkdir(dir, { recursive: true });
  for (const [relPath, content] of Object.entries(files)) {
    let full: string;
    try {
      full = await confineToDir(dir, relPath);
    } catch {
      throw new Error(`Invalid file path in skill: ${JSON.stringify(relPath)}`);
    }
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, content, "utf-8");
  }
}

// Agent-authored writes land here, never directly in the approved skills directory.
export async function proposeSkill(name: string, files: Record<string, string>): Promise<void> {
  assertSafeSkillName(name);
  const dir = join(PROPOSED_DIR, name);
  await writeSkillFiles(dir, files);

  const dirHash = await hashDirectory(dir);
  const now = new Date().toISOString();
  db.query(
    `INSERT INTO skills (name, status, dir_hash, required_secrets, optional_secrets, proposed_at)
     VALUES (?, 'proposed', ?, '[]', '[]', ?)
     ON CONFLICT(name) DO UPDATE SET status='proposed', dir_hash=excluded.dir_hash, proposed_at=excluded.proposed_at`
  ).run(name, dirHash, now);
}

// Full replace: a file dropped from the edit is removed, not left stale.
export async function editPendingSkill(name: string, files: Record<string, string>): Promise<void> {
  assertSafeSkillName(name);
  requireSkillStatus(name, "proposed");
  await rm(join(PROPOSED_DIR, name), { recursive: true, force: true });
  await proposeSkill(name, files);
}
