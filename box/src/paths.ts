// Resolves a caller's path inside the box root; anything that lands outside, including through a symlink, is refused.
import { lstatSync, realpathSync, renameSync, type Stats } from "node:fs";
import { lstat } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { numbered, type FileEntry } from "@cortex/shared";
import { BoxError } from "./errors.ts";

export const typeOf = (s: Stats): FileEntry["type"] => (s.isSymbolicLink() ? "link" : s.isDirectory() ? "dir" : s.isFile() ? "file" : "other");

/** Whether anything, a dangling link included, is at `p`. */
export const exists = (p: string) =>
  lstat(p).then(
    () => true,
    () => false,
  );

/** Moves `from` to `to`, or to the first free numbered name beside it, and returns where it went. Synchronous, so no other request takes the name in between. */
export function moveFree(from: string, to: string): string {
  let n = 1;
  while (lstatSync(numbered(to, n), { throwIfNoEntry: false })) n++;
  renameSync(from, numbered(to, n));
  return numbered(to, n);
}

const inside = (root: string, p: string) => p === root || p.startsWith(root + sep);

// The deepest ancestor that exists, resolved through symlinks.
export function realAncestor(p: string): string {
  for (let cur = p; ; cur = dirname(cur)) {
    try {
      return realpathSync(cur);
    } catch {
      if (dirname(cur) === cur) return cur;
    }
  }
}

/** Absolute path for `path` taken relative to `cwd`, both under `root`. `root` must already be a real path. */
export function resolveIn(root: string, cwd: string, path = "."): string {
  const base = resolve(root, cwd);
  const target = isAbsolute(path) ? resolve(path) : resolve(base, path);
  if (!inside(root, base) || !inside(root, target) || !inside(root, realAncestor(target))) throw new BoxError("outside_root", `${path} is outside the workspace`);
  return target;
}

/** The path as callers see it: relative to the root. */
export const shown = (root: string, abs: string) => relative(root, abs) || ".";
