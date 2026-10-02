// One markdown file the agent edits via update_memory and the user edits on the Settings page.
// run/systemPrompt.ts injects its full content every turn; there is no history or partial retrieval.
import { dataPath } from "../config/paths.ts";
import { readIfExists, writeAtomic } from "../lib/atomicFile.ts";

const MEMORY_PATH = dataPath("CORTEX_MEMORY_PATH", "memory.md");

export async function readMemory(): Promise<string> {
  return (await readIfExists(MEMORY_PATH, "utf-8")) ?? "";
}

// Whole-file replace: the model sees the full content in its system prompt and rewrites from it.
export async function writeMemory(content: string): Promise<void> {
  await writeAtomic(MEMORY_PATH, content);
}
