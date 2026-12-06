// Trash: `.trash/<date>/<entry>/` holds one removed file or folder under its own name, and `.origin.json` says where it was.
import { lstat, mkdir, readdir, readFile, rename, rm, rmdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { BoxTrashEntry, FileEntry } from "@cortex/shared";
import { BoxError } from "./errors.ts";
import { resolveIn, shown } from "./paths.ts";
import { usage } from "./scan.ts";

export const TRASH_DIR = ".trash";
const ORIGIN = ".origin.json";
const ENTRY = /^\d{4}-\d{2}-\d{2}\/[\w-]+$/;

type Origin = { path: string; name: string; type: FileEntry["type"]; size: number; trashedAt: number };

const typeOf = (s: Awaited<ReturnType<typeof lstat>>): FileEntry["type"] => (s.isSymbolicLink() ? "link" : s.isDirectory() ? "dir" : s.isFile() ? "file" : "other");

function entryDir(root: string, id: string): string {
  if (!ENTRY.test(id)) throw new BoxError("invalid", `Bad trash entry ${id}`);
  return join(root, TRASH_DIR, id);
}

export async function trash(root: string, cwd: string, path: string, now = Date.now()): Promise<BoxTrashEntry> {
  const from = resolveIn(root, cwd, path);
  const rel = shown(root, from);
  if (rel === "." || rel === TRASH_DIR || rel.startsWith(`${TRASH_DIR}/`)) throw new BoxError("invalid", `${rel} cannot be moved to Trash`);
  const s = await lstat(from);
  const size = s.isDirectory() ? (await usage(from)).bytes : s.size;
  const day = new Date(now).toISOString().slice(0, 10);
  const id = `${day}/${now.toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
  const dir = entryDir(root, id);
  await mkdir(dir, { recursive: true });
  const origin: Origin = { path: rel, name: basename(from), type: typeOf(s), size, trashedAt: now };
  await Bun.write(join(dir, ORIGIN), JSON.stringify(origin));
  await rename(from, join(dir, origin.name));
  return { id, ...origin };
}

export async function list(root: string): Promise<{ entries: BoxTrashEntry[]; bytes: number }> {
  const entries: BoxTrashEntry[] = [];
  const base = join(root, TRASH_DIR);
  for (const day of await readdir(base).catch(() => [] as string[])) {
    for (const name of await readdir(join(base, day)).catch(() => [] as string[])) {
      const id = `${day}/${name}`;
      if (!ENTRY.test(id)) continue;
      const o = await readFile(join(base, id, ORIGIN), "utf8").then(
        (t) => JSON.parse(t) as Origin,
        () => null,
      );
      if (o) entries.push({ id, ...o });
    }
  }
  entries.sort((a, b) => b.trashedAt - a.trashedAt);
  return { entries, bytes: entries.reduce((n, e) => n + e.size, 0) };
}

async function drop(root: string, id: string) {
  const dir = entryDir(root, id);
  await rm(dir, { recursive: true, force: true });
  await rmdir(dirname(dir)).catch(() => {});
}

/** Moves an entry back to `to`, or where it came from; refuses to overwrite. */
export async function restore(root: string, id: string, to?: string): Promise<{ path: string }> {
  const dir = entryDir(root, id);
  const o = await readFile(join(dir, ORIGIN), "utf8").then(
    (t) => JSON.parse(t) as Origin,
    () => null,
  );
  if (!o) throw new BoxError("not_found", "That item is no longer in Trash");
  const target = resolveIn(root, ".", to ?? o.path);
  if (
    await lstat(target).then(
      () => true,
      () => false,
    )
  )
    throw new BoxError("exists", `${shown(root, target)} already exists`);
  await mkdir(dirname(target), { recursive: true });
  await rename(join(dir, o.name), target);
  await drop(root, id);
  return { path: shown(root, target) };
}

export async function empty(root: string, o: { id?: string; before?: number }): Promise<{ removed: number }> {
  const { entries } = await list(root);
  const doomed = o.id ? entries.filter((e) => e.id === o.id) : o.before !== undefined ? entries.filter((e) => e.trashedAt < o.before!) : entries;
  for (const e of doomed) await drop(root, e.id);
  return { removed: doomed.length };
}
