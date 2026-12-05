// Request and response shapes shared by core's routes and the web client.
import type { Delta, JobState, RunTrigger, TaskEvent } from "./events.ts";
import type { TaskView } from "./view.ts";
import type { FileEntry } from "./box.ts";

export type TaskKind = "chat" | "updates" | "child" | "routine_run";

export type TaskSummary = { id: string; projectId: string; kind: TaskKind; parentId: string | null; title: string; status: string; updatedAt: number };

export type ProjectSummary = { id: string; slug: string; name: string; isHome: boolean };

export type SendMessage = { text: string; requestId: string };

/** Replaces the user message at `seq` and everything after it. */
export type RetryRequest = { seq: number; text: string; requestId: string };

export type DecideRequest = { decision: "approve" | "deny" };

export type CompactResult = { compacted: true } | { compacted: false; reason: string };

/** GET /api/auth: whether this browser is signed in, and whether anyone has signed in yet. Never carries the password. */
export type AuthState = { signedIn: boolean; firstLogin: boolean };

export type LoginRequest = { password: string };

/** What deleting a project or task removes, for the confirmation. */
export type Impact = { tasks: number; jobs: number; runningJobs: number; files: number; bytes: number };

export type JobSummary = {
  id: string;
  projectId: string;
  taskId: string | null;
  taskTitle: string;
  command: string;
  state: JobState;
  exitCode: number | null;
  startedAt: number;
  finishedAt: number | null;
  logBytes: number;
  /** Log bytes the UI has shown; the model reads from its own cursor. */
  uiCursor: number;
};

export type ListenerSummary = { port: number; address: string; pid: number | null; taskId: string | null; jobId: string | null };

export type RunSummary = {
  id: string;
  taskId: string;
  taskTitle: string;
  projectId: string;
  trigger: RunTrigger;
  status: string;
  createdAt: number;
  finishedAt: number | null;
  tokensIn: number;
  tokensOut: number;
};

export type Activity = { live: RunSummary[]; jobs: JobSummary[]; listeners: ListenerSummary[]; recent: RunSummary[]; listenersError?: string };

export type JobLog = { text: string; from: number; next: number; size: number };

export type FileListing = { path: string; entries: FileEntry[] };

export type FilePreview = { path: string; text: string; size: number; truncated: boolean; binary: boolean };

export type TrashEntry = { id: string; path: string; name: string; type: FileEntry["type"]; size: number; trashedAt: number };

export type Settings = { jobsPerTask: number; jobMinutes: number; jobLogMb: number; jobRunsInARow: number; trashDays: number };

export type SettingsState = { values: Settings; recommended: Settings };

export type Resource = "task" | "job" | "project" | "file";

/** Frames on GET /api/stream?task=<id>. A reconnect or an epoch change starts again from a snapshot. */
export type StreamFrame =
  | { type: "snapshot"; view: TaskView }
  | { type: "event"; epoch: number; event: TaskEvent }
  | { type: "delta"; delta: Delta | null }
  | { type: "changed"; resource: Resource; id: string };
