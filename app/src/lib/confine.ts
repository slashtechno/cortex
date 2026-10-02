import { lstat, realpath } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";

/** Resolves `rel` under `base` and rejects any path that escapes it, including through symlinks. */
export async function confineToDir(base: string, rel: string): Promise<string> {
  const root = await realpath(resolve(base)).catch(() => resolve(base));
  const target = resolve(root, rel);
  if (!isInside(root, target)) throw new Error(`Path escapes ${base}: ${rel}`);
  // A symlink planted by the sandbox can point outside `root`, so check the real location of the deepest existing ancestor.
  let probe = target;
  while (!(await lstat(probe).then(() => true, () => false))) probe = dirname(probe);
  if (!isInside(root, await realpath(probe))) throw new Error(`Path escapes ${base}: ${rel}`);
  return target;
}

function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}
