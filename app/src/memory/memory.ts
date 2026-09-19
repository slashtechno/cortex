// Minimal Memory (TEMP_REFACTOR_DUMP.md section 9.2): one markdown file the agent edits via the
// update_memory tool and the user edits on the Settings page, injected into the system prompt
// fresh every turn (run/systemPrompt.ts). This is NOT the git-backed, pinned/-directory design
// that section actually describes — no history, no diffs, no partial retrieval, everything in the
// file is always in context. That's real future work; this is the two-day version that gets the
// core benefit (cross-session recall that doesn't depend on the model remembering to call
// search_chats) out of a mechanism this codebase already has (a flat file under data/, same as
// vault.json.enc/auth.json) instead of a new git-repo dependency.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { dataPath } from "../config/paths.ts";

const MEMORY_PATH = dataPath("CORTEX_MEMORY_PATH", "memory.md");

export async function readMemory(): Promise<string> {
  try {
    return await readFile(MEMORY_PATH, "utf-8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw err;
  }
}

// Whole-file replace, not an append/patch API — avoids partial-edit merge logic for what's meant
// to stay one small file, and the model always has the full current content in its system prompt
// (run/systemPrompt.ts) to rewrite deliberately from, rather than patching blind.
export async function writeMemory(content: string): Promise<void> {
  await mkdir(dirname(MEMORY_PATH), { recursive: true });
  const tmp = `${MEMORY_PATH}.tmp`;
  await writeFile(tmp, content);
  await rename(tmp, MEMORY_PATH);
}
