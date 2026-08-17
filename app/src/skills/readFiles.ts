import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { assertSafeSkillName } from "./safeName.ts";
import { repoPath } from "../config/paths.ts";

const PROPOSED_DIR = process.env.CORTEX_SKILLS_PROPOSED_DIR ?? repoPath("data/skills-proposed");
const ACTIVE_DIR = process.env.CORTEX_SKILLS_ACTIVE_DIR ?? repoPath("data/skills");

// Review UI needs to see the whole directory, not just index.ts — a
// multi-file skill's diff has to cover every supporting module (see
// hash.ts's docstring for the same reasoning applied to integrity checks).
export async function readSkillFiles(name: string, status: "proposed" | "approved"): Promise<Record<string, string>> {
  assertSafeSkillName(name);
  const dir = join(status === "proposed" ? PROPOSED_DIR : ACTIVE_DIR, name);
  const out: Record<string, string> = {};
  async function walk(current: string) {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else out[relative(dir, full)] = await readFile(full, "utf-8");
    }
  }
  await walk(dir);
  return out;
}
