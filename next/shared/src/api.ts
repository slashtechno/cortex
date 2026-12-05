// Request and response shapes shared by core's routes and the web client.
import type { Delta, JobState, RunTrigger, TaskEvent } from "./events.ts";
import type { TaskView } from "./view.ts";
import type { FileEntry } from "./box.ts";

export type TaskKind = "chat" | "updates" | "child" | "routine_run";

export type Mode = "strict" | "auto";

export type TaskSummary = { id: string; projectId: string; kind: TaskKind; parentId: string | null; title: string; status: string; updatedAt: number; mode: Mode; providerId: string | null; model: string };

/** `mode` is the default for new tasks in the project. */
export type ProjectSummary = { id: string; slug: string; name: string; isHome: boolean; mode: Mode };

export type SendMessage = { text: string; requestId: string };

/** Replaces the user message at `seq` and everything after it. */
export type RetryRequest = { seq: number; text: string; requestId: string };

export type DecideRequest = { decision: "approve" | "deny" };

/** Apply runs a staged call with no run; Discard drops it. */
export type StagedDecision = "apply" | "discard";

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

export type Resource = "task" | "job" | "project" | "file" | "secret" | "rule" | "provider" | "connection" | "models" | "staged";

/** `ollama`: a server the user runs (on this machine or the network). The others manage loading themselves. */
export type ProviderKind = "ollama" | "ollama-cloud" | "openai-compatible";

/** Read only by the adapter for this kind; `numCtx` and `keepAlive` only for `ollama`. */
export type ProviderOptions = { numCtx?: number; keepAlive?: string };

export type ProviderSummary = { id: string; kind: ProviderKind; name: string; url: string; hasKey: boolean; options: ProviderOptions };

/** `apiKey`: omitted keeps the stored key, null removes it. */
export type ProviderInput = { kind: ProviderKind; name: string; url: string; apiKey?: string | null; options?: ProviderOptions };

export type ModelRef = { providerId: string; model: string };

export type ProviderModels = { providerId: string; providerName: string; kind: ProviderKind; models: { id: string }[]; error?: string };

/** The default model for new tasks, the model for background work (compaction, titles), and the Auto-mode reviewer. */
export type ModelChoices = { default: ModelRef | null; background: ModelRef | null; reviewer: ModelRef | null };

/** GET /api/setup: what the first-run path still needs. `ollama` is a local server that answered, to prefill. */
export type SetupState = { providers: number; defaultModel: ModelRef | null; done: boolean; ollama: string | null };

export type SecretSummary = { id: string; name: string; shell: boolean; createdAt: number; updatedAt: number; lastUsedAt: number | null; uses: number };

export type SecretUse = { taskId: string | null; taskTitle: string | null; tool: string; callId: string; at: number };

export type RuleVerdict = "allow" | "ask" | "deny";

/** `tool` may use * as a wildcard; `pattern` (bash only) matches the command, also with *. */
export type Rule = { id: string; tool: string; pattern: string | null; verdict: RuleVerdict; createdAt: number };

export type ConnectionAuth = "none" | "token" | "oauth";

export type ConnectionStatus = "new" | "ready" | "needs_auth" | "error";

/** `gate`: what Auto does with a call when no policy is set: run (read-only), ask (sends, publishes or deletes) or review. */
export type ConnectionToolSummary = { name: string; toolName: string; description: string; readOnly: boolean; destructive: boolean; openWorld: boolean; policy: RuleVerdict | null; gate: "run" | "ask" | "review" };

export type ConnectionSummary = {
  id: string;
  name: string;
  url: string;
  auth: ConnectionAuth;
  header: string | null;
  hasCredentials: boolean;
  status: ConnectionStatus;
  error: string | null;
  listedAt: number | null;
  tools: ConnectionToolSummary[];
  projectIds: string[];
};

export type ConnectionInput = { name: string; url: string; auth: ConnectionAuth; header?: string | null; token?: string | null };

/** A staged call waiting for Apply or Discard, across tasks. */
export type StagedSummary = { actionId: string; taskId: string; taskTitle: string; tool: string; args: Record<string, unknown>; reason: string; createdAt: number; expiresAt: number | null };

export type SearchSettings = { hasKey: boolean };

/** Frames on GET /api/stream?task=<id>. A reconnect or an epoch change starts again from a snapshot. */
export type StreamFrame =
  | { type: "snapshot"; view: TaskView }
  | { type: "event"; epoch: number; event: TaskEvent }
  | { type: "delta"; delta: Delta | null }
  | { type: "changed"; resource: Resource; id: string };
