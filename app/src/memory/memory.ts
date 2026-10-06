// Persistent memory: a list of short entries the agent changes through update_memory and the user edits on
// the Settings page. run/systemPrompt.ts injects every entry each turn; there is no history or retrieval.
import { dirname, join } from "node:path";
import { rename } from "node:fs/promises";
import { dataPath } from "../config/paths.ts";
import { readIfExists, writeAtomic } from "../lib/atomicFile.ts";

const MEMORY_PATH = dataPath("CORTEX_MEMORY_PATH", "memory.json");

// What the agent may grow memory to, in characters of entry text; every entry is in every prompt, so this is
// a per-turn cost. The user's own edits on the Settings page are not capped.
export const MEMORY_MAX_CHARS = 3000;

export interface MemoryEntry {
  id: string;
  text: string;
  created: string;
}

// `next` only ever grows, so an id the agent saw earlier never points at a different entry later.
interface MemoryFile {
  next: number;
  entries: MemoryEntry[];
}

// One writer at a time: each change reads the file, edits it and writes it back.
let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

// A markdown memory file from before entries: one entry per non-empty line, list markers dropped. The
// old file is kept beside the new one as memory.md.migrated.
async function migrateLegacy(): Promise<MemoryFile | null> {
  const legacyPath = join(dirname(MEMORY_PATH), "memory.md");
  const legacy = await readIfExists(legacyPath, "utf-8");
  if (legacy === null) return null;
  const created = new Date().toISOString();
  const entries = legacy
    .split("\n")
    .map((line) => line.trim().replace(/^[-*]\s+/, ""))
    .filter(Boolean)
    .map((text, i) => ({ id: `m${i + 1}`, text, created }));
  const file = { next: entries.length + 1, entries };
  await writeAtomic(MEMORY_PATH, JSON.stringify(file, null, 2));
  await rename(legacyPath, `${legacyPath}.migrated`);
  return file;
}

async function load(): Promise<MemoryFile> {
  const raw = await readIfExists(MEMORY_PATH, "utf-8");
  if (raw !== null) return JSON.parse(raw) as MemoryFile;
  return (await migrateLegacy()) ?? { next: 1, entries: [] };
}

const save = (file: MemoryFile) => writeAtomic(MEMORY_PATH, JSON.stringify(file, null, 2));

export async function readMemory(): Promise<MemoryEntry[]> {
  return (await load()).entries;
}

export const memoryChars = (entries: MemoryEntry[]) => entries.reduce((sum, e) => sum + e.text.length, 0);

// One entry per line with its id, as the model sees it.
export const renderMemory = (entries: MemoryEntry[]) => entries.map((e) => `[${e.id}] ${e.text}`).join("\n");

function entryText(text: string | undefined): string {
  const clean = text?.trim();
  if (!clean) throw new Error("`text` is empty");
  return clean;
}

// A result over the cap is refused unless it shrinks memory, so an oversized memory can always be cut down.
function checkCap(before: MemoryEntry[], after: MemoryEntry[]): void {
  const next = memoryChars(after);
  if (next > MEMORY_MAX_CHARS && next >= memoryChars(before)) {
    throw new Error(
      `Memory would be ${next} characters; the limit is ${MEMORY_MAX_CHARS}. ` +
        "Shorten or remove an entry first (edit it to something shorter, or remove it)."
    );
  }
}

export type MemoryChange =
  | { action: "add"; text?: string }
  | { action: "edit"; id?: string; text?: string }
  | { action: "remove"; id?: string };

// The agent's only way to change memory. A wrong call is an error the model reads, never lost entries.
export function changeMemory(change: MemoryChange): Promise<{ id: string; used: number }> {
  return exclusive(async () => {
    const file = await load();
    const before = file.entries;
    let after: MemoryEntry[];
    let id: string;
    if (change.action === "add") {
      id = `m${file.next}`;
      after = [...before, { id, text: entryText(change.text), created: new Date().toISOString() }];
      file.next++;
    } else {
      const target = before.find((e) => e.id === change.id);
      if (!target) throw new Error(`No memory entry with id "${change.id ?? ""}". Use an id shown in your memory.`);
      id = target.id;
      after =
        change.action === "remove"
          ? before.filter((e) => e !== target)
          : before.map((e) => (e === target ? { ...e, text: entryText(change.text) } : e));
    }
    checkCap(before, after);
    await save({ next: file.next, entries: after });
    return { id, used: memoryChars(after) };
  });
}

// The Settings page: no cap, and the same id rules.
export function addMemoryEntry(text: string): Promise<MemoryEntry> {
  return exclusive(async () => {
    const file = await load();
    const entry = { id: `m${file.next}`, text: entryText(text), created: new Date().toISOString() };
    await save({ next: file.next + 1, entries: [...file.entries, entry] });
    return entry;
  });
}

export function editMemoryEntry(id: string, text: string): Promise<boolean> {
  return exclusive(async () => {
    const file = await load();
    if (!file.entries.some((e) => e.id === id)) return false;
    await save({ ...file, entries: file.entries.map((e) => (e.id === id ? { ...e, text: entryText(text) } : e)) });
    return true;
  });
}

export function removeMemoryEntry(id: string): Promise<boolean> {
  return exclusive(async () => {
    const file = await load();
    if (!file.entries.some((e) => e.id === id)) return false;
    await save({ ...file, entries: file.entries.filter((e) => e.id !== id) });
    return true;
  });
}

// Test and migration helper: forget every entry (ids keep counting up).
export function clearMemory(): Promise<void> {
  return exclusive(async () => save({ ...(await load()), entries: [] }));
}
