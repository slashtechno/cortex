// Which box paths the Files screen may touch: only projects/ and apps/, never the box's own bookkeeping or Trash's internals.
import { posix } from "node:path";

export class Refused extends Error {}

export const PROJECTS = "projects";
export const APPS = "apps";
const TASK_DIR = /^t_[\w-]+$/;

/** A normalized path under projects/ or apps/, or a Refused error. */
export function confine(path: string): string {
  const p = posix.normalize(`/${path}`).slice(1).replace(/\/$/, "");
  if (![PROJECTS, APPS].includes(p.split("/")[0]!)) throw new Refused("Only files under projects/ and apps/ can be opened here.");
  return p;
}

export const inApps = (path: string) => path.startsWith(`${APPS}/`);

export const isTaskDir = (name: string) => TASK_DIR.test(name);

/** A project, shared or task folder itself, which goes only with its row. */
export function isOwned(path: string): boolean {
  if (inApps(path)) return false;
  const { slug, rest } = parts(path);
  return !slug || !rest.length || (rest.length === 1 && (isTaskDir(rest[0]!) || rest[0] === "shared"));
}

/** `projects/<slug>/<rest>` split into its parts. */
export function parts(path: string): { slug: string | null; rest: string[] } {
  const [root, slug, ...rest] = path.split("/");
  return root === PROJECTS && slug ? { slug, rest } : { slug: null, rest: [] };
}
