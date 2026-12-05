// Request and response shapes shared by core's routes and the web client.
import type { Delta, TaskEvent } from "./events.ts";
import type { TaskView } from "./view.ts";

export type TaskSummary = { id: string; projectId: string; title: string; status: string; updatedAt: number };

export type ProjectSummary = { id: string; slug: string; name: string; isHome: boolean };

export type SendMessage = { text: string; requestId: string };

/** Replaces the user message at `seq` and everything after it. */
export type RetryRequest = { seq: number; text: string; requestId: string };

export type DecideRequest = { decision: "approve" | "deny" };

export type CompactResult = { compacted: true } | { compacted: false; reason: string };

/** GET /api/auth: whether this browser is signed in, and whether anyone has signed in yet. Never carries the password. */
export type AuthState = { signedIn: boolean; firstLogin: boolean };

export type LoginRequest = { password: string };

/** Frames on GET /api/stream?task=<id>. A reconnect or an epoch change starts again from a snapshot. */
export type StreamFrame =
  | { type: "snapshot"; view: TaskView }
  | { type: "event"; epoch: number; event: TaskEvent }
  | { type: "delta"; delta: Delta | null }
  | { type: "changed"; resource: "task"; id: string };
