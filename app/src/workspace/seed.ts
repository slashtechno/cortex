// Puts what ships with Cortex into the workspace: the built-in skills, copied once and then the user's to change.
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import type { Box } from "../box/port.ts";
import { ensureWorkspaceDirs, skillsDir } from "./layout.ts";

const BUILTIN_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../builtin-skills");

async function* walk(dir: string, rel = ""): AsyncGenerator<string> {
  for (const e of await readdir(join(dir, rel), { withFileTypes: true })) {
    const path = posix.join(rel, e.name);
    if (e.isDirectory()) yield* walk(dir, path);
    else yield path;
  }
}

export async function seedWorkspace(box: Box): Promise<void> {
  await ensureWorkspaceDirs(box);
  const fs = box.fs(skillsDir());
  for (const e of await readdir(BUILTIN_DIR, { withFileTypes: true })) {
    if (!e.isDirectory() || (await fs.exists(e.name))) continue;
    for await (const file of walk(join(BUILTIN_DIR, e.name))) {
      const target = posix.join(e.name, file);
      await fs.createDir(posix.dirname(target), { recursive: true });
      await fs.writeFile(target, new Uint8Array(await readFile(join(BUILTIN_DIR, e.name, file))));
    }
  }
}

// The box may still be starting when the app is; waits for its daemon to answer.
export async function waitForBox(box: Box, timeoutMs = 120_000): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      await box.fs("/").exists("/");
      return true;
    } catch {
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  return false;
}
