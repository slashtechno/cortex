// Which box paths the Files screen may touch: only projects/, never the box's own bookkeeping or Trash's internals.
import { posix } from "node:path";

export class Refused extends Error {}

export const PROJECTS = "projects";
const TASK_DIR = /^t_[\w-]+$/;

/** A normalized path under projects/, or a Refused error. */
export function confine(path: string): string {
  const p = posix.normalize(`/${path}`).slice(1).replace(/\/$/, "");
  if (p !== PROJECTS && !p.startsWith(`${PROJECTS}/`)) throw new Refused("Only files under projects/ can be opened here.");
  return p;
}

export const isTaskDir = (name: string) => TASK_DIR.test(name);

/** A project, shared or task folder itself, which goes only with its row. */
export function isOwned(path: string): boolean {
  const { slug, rest } = parts(path);
  return !slug || !rest.length || (rest.length === 1 && (isTaskDir(rest[0]!) || rest[0] === "shared"));
}

/** `projects/<slug>/<rest>` split into its parts. */
export function parts(path: string): { slug: string | null; rest: string[] } {
  const [root, slug, ...rest] = path.split("/");
  return root === PROJECTS && slug ? { slug, rest } : { slug: null, rest: [] };
}
