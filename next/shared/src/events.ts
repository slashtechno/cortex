// The task log's event types: the only record of what happened in a task. Everything the UI shows is a fold of these.

export type Usage = { input: number; cached: number; output: number };

export type ToolCall = { callId: string; tool: string; args: Record<string, unknown> };

/** Who decided a gate verdict: the mode itself, a user rule, the command parser, the connection rule or the reviewer. */
export type GateBy = "mode" | "rule" | "parser" | "connection" | "reviewer";

/** `stage`: an unattended run records the call for the user to apply later, and goes on without it. */
export type Verdict = "run" | "ask" | "stage" | "deny";

/** How a pending action ended: the user's tap, or the task moving on without it. */
export type Decision = "approved" | "denied" | "expired";

export type JobState = "running" | "done" | "failed" | "stopped" | "lost";

/** A background job as the log knows it: started by a call, ended by a notice or a `job` call. */
export type JobStatus = { id: string; state: JobState; exitCode?: number | null; ms?: number };

export type ChildStatus = { id: string; state: "running" | "done" | "failed" | "stopped" };

export type NoticeSource = "job" | "wake" | "system" | "child";

export type EventData = {
  /** `summary` replaces the history before `keepFrom` (a compaction); without it, only the prefix changes. */
  "context.set": { system: string; tools: ToolDef[]; summary?: string; keepFrom?: number };
  "message.user": { text: string; requestId: string };
  /** `job` or `child` carries the end of what the notice reports, so the line that started it can show it. */
  notice: { source: NoticeSource; ref?: string; text: string; job?: JobStatus; child?: ChildStatus; nudge?: boolean };
  "run.started": { runId: string; trigger: RunTrigger; model: string; attended: boolean };
  /** `readSeq`: the last event the step had read, so input that arrived during the step is still answered. */
  "message.assistant": { runId: string; text: string; thinking?: string; toolCalls: ToolCall[]; usage: Usage; readSeq?: number };
  "tool.gated": { callId: string; verdict: Verdict; by: GateBy; reason: string; actionId?: string };
  "tool.started": { callId: string; executionId: string };
  /** `job`: the job this call started. `jobs`: jobs this call saw end. `child`: the child task it started. */
  "tool.finished": { callId: string; ok: boolean; output: string; maybeRan?: boolean; filesChanged?: string[]; job?: JobStatus; jobs?: JobStatus[]; child?: ChildStatus };
  /** `staged`: the action was staged, so approved means Apply and denied means Discard. */
  "action.settled": { actionId: string; callId: string; decision: Decision; note?: string; staged?: boolean };
  /** The result of applying a staged call, which ran with no run. */
  "action.applied": { actionId: string; callId: string; ok: boolean; output: string; maybeRan?: boolean; filesChanged?: string[] };
  "run.finished": { runId: string; status: "done" | "error" | "aborted"; error?: string; usage: Usage };
};

export type EventType = keyof EventData;

export type TaskEvent = { [K in EventType]: { seq: number; type: K; data: EventData[K]; at: number } }[EventType];

export type RunTrigger = "message" | "wake" | "job" | "child" | "action" | "resume";

export type ToolDef = { name: string; description: string; parameters: Record<string, unknown> };

/** A live frame that is never stored: the model step in progress, or the tail of a running tool's output. */
export type Delta = { runId: string; text: string; thinking: string; tool?: { callId: string; output: string } };
