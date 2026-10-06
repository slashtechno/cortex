// One markdown file the agent edits via update_memory and the user edits on the Settings page.
// run/systemPrompt.ts injects its full content every turn; there is no history or partial retrieval.
import { dataPath } from "../config/paths.ts";
import { readIfExists, writeAtomic } from "../lib/atomicFile.ts";

const MEMORY_PATH = dataPath("CORTEX_MEMORY_PATH", "memory.md");

// What the agent may grow the file to; the whole file is in every prompt, so this is a per-turn cost.
// The user's own edits on the Settings page are not capped.
export const MEMORY_MAX_CHARS = 3000;

export async function readMemory(): Promise<string> {
  return (await readIfExists(MEMORY_PATH, "utf-8")) ?? "";
}

// Whole-file replace, for the Settings page.
export async function writeMemory(content: string): Promise<void> {
  await writeAtomic(MEMORY_PATH, content);
}

export type MemoryEdit = { add: string } | { old: string; new: string };

// The agent's only way to change the file: append a note, or replace text that appears exactly once.
// A wrong call is an error the model reads, never a lost file. A result over the cap is refused unless
// it shrinks the file, so an oversized file can always be cut down.
export function applyMemoryEdit(current: string, edit: MemoryEdit): string {
  let next: string;
  if ("add" in edit) {
    const note = edit.add.trim();
    if (!note) throw new Error("`add` is empty");
    next = current.trim() ? `${current.trimEnd()}\n${note}\n` : `${note}\n`;
  } else {
    if (!edit.old) throw new Error("`old` is empty; use `add` to append a note");
    const first = current.indexOf(edit.old);
    if (first === -1) throw new Error("`old` was not found in memory. Copy it exactly as it appears.");
    if (current.indexOf(edit.old, first + 1) !== -1) {
      throw new Error("`old` appears more than once in memory. Include more of the surrounding text so it matches once.");
    }
    next = current.slice(0, first) + edit.new + current.slice(first + edit.old.length);
  }
  if (next.length > MEMORY_MAX_CHARS && next.length >= current.length) {
    throw new Error(
      `Memory would be ${next.length} characters; the limit is ${MEMORY_MAX_CHARS}. ` +
        "Shorten or delete something first (replace text with a shorter version, or with an empty `new`)."
    );
  }
  return next;
}
