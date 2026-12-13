// One vocabulary for a task's state, so the lists, the task header and push notifications use the same words.
import type { TaskStatus } from "./view.ts";

export type State = "running" | "waiting" | "failed" | "done" | "staged" | "idle";

export const STATE_WORD: Record<State, string> = {
  running: "Working",
  waiting: "Needs you",
  failed: "Failed",
  done: "Done",
  staged: "Staged for you",
  idle: "Idle",
};

/** A run's stored status (`runs.status`) as a state; a parked run waits on a decision. */
export const runState = (status: string): State =>
  status === "running" || status === "queued" ? "running" : status === "parked" ? "waiting" : status === "error" ? "failed" : status === "done" ? "done" : "idle";

/** A folded task view's status as a state. */
export const viewState = (status: TaskStatus): State => (status === "error" ? "failed" : status);
