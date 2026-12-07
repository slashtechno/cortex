// A size-and-mtime picture of a folder, so files a shell command made or changed can be listed after it runs.
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { shown } from "./paths.ts";

// Bookkeeping and dependency folders change constantly and would bury what the command did.
const SKIP = new Set([".cortex", ".git", "node_modules", ".venv", "__pycache__"]);
const MAX_ENTRIES = 10_000;

export type Snapshot = { files: Map<string, string>; truncated: boolean };

export async function snapshot(dir: string, max = MAX_ENTRIES): Promise<Snapshot> {
  const files = new Map<string, string>();
  let truncated = false;
  const walk = async (d: string): Promise<void> => {
    const entries = await readdir(d, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (files.size >= max) return void (truncated = true);
      const p = join(d, e.name);
      if (e.isDirectory()) {
        if (!SKIP.has(e.name)) await walk(p);
      } else {
        const s = await lstat(p).catch(() => null);
        if (s) files.set(p, `${s.size}:${Math.round(s.mtimeMs)}`);
      }
    }
  };
  await walk(dir);
  return { files, truncated };
}

/** Paths created, changed or removed between two pictures, relative to the root; undefined when either was cut short. */
export function changed(root: string, a: Snapshot, b: Snapshot): string[] | undefined {
  if (a.truncated || b.truncated) return undefined;
  const out: string[] = [];
  for (const [p, v] of b.files) if (a.files.get(p) !== v) out.push(shown(root, p));
  for (const p of a.files.keys()) if (!b.files.has(p)) out.push(shown(root, p));
  return out.sort();
}

/** Total bytes and files under a folder, following nothing. */
export async function usage(dir: string): Promise<{ bytes: number; files: number }> {
  let bytes = 0;
  let files = 0;
  const walk = async (d: string): Promise<void> => {
    for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
      const p = join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else {
        files++;
        bytes += (await lstat(p).catch(() => null))?.size ?? 0;
      }
    }
  };
  const s = await lstat(dir).catch(() => null);
  if (!s) return { bytes: 0, files: 0 };
  if (!s.isDirectory()) return { bytes: s.size, files: 1 };
  await walk(dir);
  return { bytes, files };
}
