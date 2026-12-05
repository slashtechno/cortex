// Request and response shapes shared by core's routes and the web client.
import type { Delta, TaskEvent } from "./events.ts";
import type { TaskView } from "./view.ts";

export type TaskSummary = { id: string; projectId: string; title: string; status: string; updatedAt: number };

export type ProjectSummary = { id: string; slug: string; name: string; isHome: boolean };

export type SendMessage = { text: string; requestId: string };

/** Frames on GET /api/stream?task=<id>. A reconnect starts again from a snapshot. */
export type StreamFrame =
  | { type: "snapshot"; view: TaskView }
  | { type: "event"; event: TaskEvent }
  | { type: "delta"; delta: Delta | null }
  | { type: "changed"; resource: "task"; id: string };
