// File operations over the box root, including Trash. Writes land atomically through a sibling temp file.
import { lstat, mkdir, readdir, rename, rm } from "node:fs/promises";
import type { Stats } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import type { FileEntry, FsRequest, FsResponse } from "@cortex/shared";
import { BoxError } from "./errors.ts";
import { resolveIn, shown } from "./paths.ts";
import { usage } from "./scan.ts";
import * as trash from "./trash.ts";

const READ_DEFAULT = 1024 * 1024;

const typeOf = (s: Stats): FileEntry["type"] => (s.isSymbolicLink() ? "link" : s.isDirectory() ? "dir" : s.isFile() ? "file" : "other");
const entry = (name: string, s: Stats): FileEntry => ({ name, type: typeOf(s), size: s.size, mtime: Math.round(s.mtimeMs) });

const exists = (p: string) =>
  lstat(p).then(
    () => true,
    () => false,
  );

// Skills are written by core only (the container mounts the folder read-only); file operations refuse it here too.
function writable(root: string, abs: string): string {
  const rel = relative(root, abs);
  if (rel === "skills" || rel.startsWith(`skills${sep}`)) throw new BoxError("permission_denied", "skills/ is read-only here; skills change through the skill_write tool");
  return abs;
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
      const binary = bytes.subarray(0, 8192).includes(0);
      return { path: shown(root, p), text: binary ? "" : new TextDecoder().decode(bytes), size: s.size, truncated: s.size > max, binary };
    }
    case "write": {
      const p = writable(root, resolveIn(root, r.cwd, r.path));
      const created = !(await exists(p));
      await mkdir(dirname(p), { recursive: true });
      const temp = join(dirname(p), `.${basename(p)}.${crypto.randomUUID()}.part`);
      try {
        const size = await Bun.write(temp, r.content);
        await rename(temp, p);
        return { path: shown(root, p), size, created };
      } catch (e) {
        await rm(temp, { force: true });
        throw e;
      }
    }
    case "move": {
      const from = writable(root, resolveIn(root, r.cwd, r.from));
      const to = writable(root, resolveIn(root, r.cwd, r.to));
      if (await exists(to)) throw new BoxError("exists", `${r.to} already exists`);
      await mkdir(dirname(to), { recursive: true });
      await rename(from, to);
      return { from: shown(root, from), to: shown(root, to) };
    }
    case "remove": {
      const p = writable(root, resolveIn(root, r.cwd, r.path));
      if (p === root) throw new BoxError("invalid", "The workspace root cannot be removed");
      const removed = await exists(p);
      await rm(p, { recursive: true, force: true });
      return { path: shown(root, p), removed };
    }
    case "mkdir": {
      const p = writable(root, resolveIn(root, r.cwd, r.path));
      await mkdir(p, { recursive: true });
      return { path: shown(root, p) };
    }
    case "usage": {
      const p = resolveIn(root, r.cwd, r.path);
      return { path: shown(root, p), ...(await usage(p)) };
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
