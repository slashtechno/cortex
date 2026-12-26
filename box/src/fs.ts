// File operations over the box root, including Trash and streamed uploads. Writes land atomically through a sibling temp file.
import { cp, lstat, mkdir, readdir, rename, rm } from "node:fs/promises";
import type { Stats } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import { pageLines, type FileEntry, type FsRequest, type FsResponse, type OnExists } from "@cortex/shared";
import { BoxError } from "./errors.ts";
import { exists, moveFree, realAncestor, resolveIn, shown, typeOf } from "./paths.ts";
import { usage } from "./scan.ts";
import * as trash from "./trash.ts";

const READ_DEFAULT = 1024 * 1024;
// A NUL byte this early marks a file as binary.
const BINARY_SNIFF = 8192;

const entry = (name: string, s: Stats): FileEntry => ({ name, type: typeOf(s), size: s.size, mtime: Math.round(s.mtimeMs) });

/** Writes through a sibling temp file, so a reader never sees half a file. `number`: under the first free name beside `p`, picked once the data is here. */
export async function writeAtomic(p: string, data: Response, number = false): Promise<{ path: string; size: number }> {
  await mkdir(dirname(p), { recursive: true });
  const temp = join(dirname(p), `.${basename(p)}.${crypto.randomUUID()}.part`);
  try {
    const size = await Bun.write(temp, data);
    if (number) return { path: moveFree(temp, p), size };
    await rename(temp, p);
    return { path: p, size };
  } catch (e) {
    await rm(temp, { force: true });
    throw e;
  }
}

// Skills are written by core only (the container mounts the folder read-only); file operations refuse it here too, through a symlink as well.
function writable(root: string, abs: string): string {
  const inSkills = (p: string) => {
    const rel = relative(root, p);
    return rel === "skills" || rel.startsWith(`skills${sep}`);
  };
  if (inSkills(abs) || inSkills(realAncestor(abs))) throw new BoxError("permission_denied", "skills/ is read-only here; skills are suggested through the skill_write tool");
  return abs;
}

/** Writes a body to a file as it arrives. A folder at the path is never replaced. */
export async function writeStream(root: string, path: string, body: ReadableStream<Uint8Array>, onExists: OnExists): Promise<{ path: string; size: number; created: boolean }> {
  const p = writable(root, resolveIn(root, ".", path));
  if (p === root) throw new BoxError("invalid", "Name the file to write");
  const number = onExists === "number";
  const now = number ? null : await lstat(p).catch(() => null);
  if (now?.isDirectory()) throw new BoxError("is_directory", `${path} is a folder`);
  if (now && onExists === "refuse") throw new BoxError("exists", `${path} already exists`);
  const w = await writeAtomic(p, new Response(body), number);
  return { path: shown(root, w.path), size: w.size, created: !now };
}

export async function runFs(root: string, r: FsRequest): Promise<FsResponse[FsRequest["op"]]> {
  switch (r.op) {
    case "list": {
      const dir = resolveIn(root, r.cwd, r.path);
      const names = await readdir(dir);
      const entries = await Promise.all(names.map(async (n) => entry(n, await lstat(join(dir, n)))));
      entries.sort((a, b) => Number(b.type === "dir") - Number(a.type === "dir") || a.name.localeCompare(b.name));
      return { path: shown(root, dir), entries };
    }
    case "stat": {
      const p = resolveIn(root, r.cwd, r.path);
      return { path: shown(root, p), ...entry(basename(p), await lstat(p)) };
    }
    case "read": {
      const p = resolveIn(root, r.cwd, r.path);
      const s = await lstat(p);
      if (s.isDirectory()) throw new BoxError("is_directory", `${r.path} is a folder`);
      const max = r.maxBytes ?? READ_DEFAULT;
      const bytes = await Bun.file(p).slice(0, max).bytes();
      const binary = bytes.subarray(0, BINARY_SNIFF).includes(0);
      return { path: shown(root, p), text: binary ? "" : new TextDecoder().decode(bytes), size: s.size, mtime: Math.round(s.mtimeMs), truncated: s.size > max, binary };
    }
    case "lines": {
      const p = resolveIn(root, r.cwd, r.path);
      const s = await lstat(p);
      if (s.isDirectory()) throw new BoxError("is_directory", `${r.path} is a folder`);
      const file = Bun.file(p);
      const binary = (await file.slice(0, BINARY_SNIFF).bytes()).includes(0);
      const page = binary ? { lines: [], total: 0, wrapped: false } : await pageLines(file.stream(), r);
      return { path: shown(root, p), size: s.size, binary, ...page };
    }
    case "write": {
      const p = writable(root, resolveIn(root, r.cwd, r.path));
      const created = !(await exists(p));
      const { size } = await writeAtomic(p, new Response(r.content));
      return { path: shown(root, p), size, created };
    }
    case "move": {
      const from = writable(root, resolveIn(root, r.cwd, r.from));
      const to = writable(root, resolveIn(root, r.cwd, r.to));
      if (await exists(to)) throw new BoxError("exists", `${r.to} already exists`);
      await mkdir(dirname(to), { recursive: true });
      await rename(from, to);
      return { from: shown(root, from), to: shown(root, to) };
    }
    case "copy": {
      const from = resolveIn(root, r.cwd, r.from);
      const to = writable(root, resolveIn(root, r.cwd, r.to));
      if (to === from || to.startsWith(from + sep)) throw new BoxError("invalid", `${r.from} cannot be copied into itself`);
      await lstat(from);
      if (await exists(to)) throw new BoxError("exists", `${r.to} already exists`);
      await mkdir(dirname(to), { recursive: true });
      // Links are copied as links, never followed out of the workspace.
      await cp(from, to, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
      return { from: shown(root, from), to: shown(root, to) };
    }
    case "mkdir": {
      const p = writable(root, resolveIn(root, r.cwd, r.path));
      await mkdir(p, { recursive: true });
      return { path: shown(root, p) };
    }
    case "usage": {
      const each = await Promise.all(r.paths.map((p) => usage(resolveIn(root, r.cwd, p))));
      return { bytes: each.reduce((n, u) => n + u.bytes, 0), files: each.reduce((n, u) => n + u.files, 0) };
    }
    case "trash":
      writable(root, resolveIn(root, r.cwd, r.path));
      return trash.trash(root, r.cwd, r.path);
    case "trashList":
      return trash.list(root);
    case "restore":
      if (r.to) writable(root, resolveIn(root, ".", r.to));
      return trash.restore(root, r.id, r.to);
    case "emptyTrash":
      return trash.empty(root, r);
  }
}
