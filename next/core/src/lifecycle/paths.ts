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

/** `projects/<slug>/<rest>` split into its parts. */
export function parts(path: string): { slug: string | null; rest: string[] } {
  const [root, slug, ...rest] = path.split("/");
  return root === PROJECTS && slug ? { slug, rest } : { slug: null, rest: [] };
}
