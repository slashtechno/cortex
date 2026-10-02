import { lstat, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

// Real location of `path`, resolving symlinks in its deepest existing ancestor; the rest is appended as-is.
async function realpathOfDeepestExisting(path: string): Promise<string> {
  let probe = path;
  const missing: string[] = [];
  while (!(await lstat(probe).then(() => true, () => false))) {
    missing.unshift(basename(probe));
    probe = dirname(probe);
  }
  return join(await realpath(probe), ...missing);
}

/** Resolves `rel` under `base` and rejects any path that escapes it, including through symlinks. */
export async function confineToDir(base: string, rel: string, label = "the base directory"): Promise<string> {
  const root = await realpathOfDeepestExisting(resolve(base));
  const target = resolve(root, rel);
  const escape = () => new Error(`Path "${rel}" escapes ${label}`);
  if (!isInside(root, target)) throw escape();
  // A symlink planted by the sandbox can point outside `root`, so compare real locations.
  if (!isInside(root, await realpathOfDeepestExisting(target))) throw escape();
  return target;
}

function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}
