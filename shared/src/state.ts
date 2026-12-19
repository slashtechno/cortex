// One vocabulary for a task's state, so the lists, the task header and push notifications use the same words.
import type { TaskStatus } from "./view.ts";

export type State = "running" | "waiting" | "failed" | "done" | "idle";

export const STATE_WORD: Record<State, string> = {
  running: "Working",
  waiting: "Needs you",
  failed: "Failed",
  done: "Done",
  idle: "Idle",
};

/** A run's stored status (`runs.status`) as a state; a parked run waits on a decision. */
export const runState = (status: string): State =>
  status === "running" || status === "queued" ? "running" : status === "parked" ? "waiting" : status === "error" ? "failed" : status === "done" ? "done" : "idle";

/** A folded task view's status as a state. */
export const viewState = (status: TaskStatus): State => (status === "error" ? "failed" : status);

/** Children a compaction summary names; read_task names them all. */
export const CHILDREN_NAMED = 20;

/** A task's children for a model, running ones first, then the newest: each as a /t/ link, its title and how its latest run went; "" when it has none. */
export function describeChildren(children: { id: string; title: string; status: string }[], parentId: string, limit = Number.POSITIVE_INFINITY): string {
  if (!children.length) return "";
  const live = (c: { status: string }) => ["running", "waiting"].includes(runState(c.status));
  const named = [...children.filter(live), ...children.filter((c) => !live(c)).reverse()].slice(0, limit);
  const more = children.length - named.length;
  const list = named.map((c) => `/t/${c.id} "${c.title || "Untitled"}" (${STATE_WORD[runState(c.status)].toLowerCase()})`).join(", ");
  return `Child tasks: ${list}${more ? `, and ${more} more (read_task /t/${parentId})` : ""}`;
}

/** How a call that did not run begins its output, which the model reads and the web app counts as retried once the same tool succeeds. */
export const NOT_RUN = "NOT RUN:";
