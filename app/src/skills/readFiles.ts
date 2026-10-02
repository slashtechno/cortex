import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { assertSafeSkillName } from "./safeName.ts";
import { ACTIVE_DIR, PROPOSED_DIR } from "./paths.ts";

// Every file under `dir`, keyed by relative path.
export async function readDirFiles(dir: string): Promise<Record<string, string>> {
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

// Review has to cover every file in the skill directory, not just index.ts.
export async function readSkillFiles(name: string, status: "proposed" | "approved"): Promise<Record<string, string>> {
  assertSafeSkillName(name);
  return readDirFiles(join(status === "proposed" ? PROPOSED_DIR : ACTIVE_DIR, name));
}
