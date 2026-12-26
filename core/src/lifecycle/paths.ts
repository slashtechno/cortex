// Which box paths the Files screen may touch: only projects/, tasks/ and apps/, never the box's own bookkeeping or Trash's internals.
import { posix } from "node:path";
import { APPS, PROJECTS, TASKS } from "@cortex/shared";

export class Refused extends Error {}

/** A path's parts: which root it is in, whose folder there, and what is inside that. */
export function parts(path: string): { root: string; owner: string | undefined; rest: string[] } {
  const [root = "", owner, ...rest] = path.split("/");
  return { root, owner, rest };
}

/** A normalized path under projects/, tasks/ or apps/, or a Refused error. */
export function confine(path: string): string {
  const p = posix.normalize(`/${path}`).slice(1).replace(/\/$/, "");
  if (![PROJECTS, TASKS, APPS].includes(parts(p).root)) throw new Refused("Only files of projects, tasks and apps can be opened here.");
  return p;
}
