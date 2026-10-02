import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";

// Hash of the whole directory tree, so integrity covers supporting modules, not just index.ts.
export async function hashDirectory(dir: string): Promise<string> {
  const paths: string[] = [];
  async function walk(current: string) {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else paths.push(full);
    }
  }
  await walk(dir);
  paths.sort(); // readdir order varies by filesystem

  const hash = createHash("sha256");
  for (const path of paths) {
    hash.update(relative(dir, path));
    hash.update("\0");
    hash.update(await readFile(path));
    hash.update("\0");
  }
  return hash.digest("hex");
}
