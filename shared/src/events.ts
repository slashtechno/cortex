// The task log's event types: the only record of what happened in a task. Everything the UI shows is a fold of these.

export type Usage = { input: number; cached: number; output: number };

export type ToolCall = { callId: string; tool: string; args: Record<string, unknown> };

/** Who decided a gate verdict: the mode itself, a user rule, the command parser, the connection rule or the reviewer. `read`: the call only reads, so nothing weighed it. */
export type GateBy = "read" | "mode" | "rule" | "parser" | "connection" | "reviewer";

/** `stage`: an unattended run records the call for the user to apply later, and goes on without it. */
export type Verdict = "run" | "ask" | "stage" | "deny";

/** How a pending action ended: the user's tap, or the task moving on without it. */
export type Decision = "approved" | "denied" | "expired";

/** What a gated call acts on, looked up by core rather than taken from the model's words. `name`: a kept memory's text or a schedule's title. For a browser step, `site` and `element` are as the page has them; `browser`: which of the user's own it is, by its connection's name. `grant`: it waits for the user to allow the site in that browser. */
export type GateTarget = { name?: string; browser?: string; site?: string; element?: string; grant?: true };

export type JobState = "running" | "done" | "failed" | "stopped" | "lost";

/** A background job as the log knows it: started by a call, ended by a notice or a `job` call. */
export type JobStatus = { id: string; state: JobState; exitCode?: number | null; ms?: number };

export type ChildStatus = { id: string; state: "running" | "done" | "failed" | "stopped" };

export type NoticeSource = "job" | "schedule" | "system" | "child" | "task";

/** What a notice keeps of its schedule, even after the row changes. */
export type ScheduleRef = { instruction: string };

/** A memory loaded into a task's prefix. */
export type LoadedMemory = { id: string; kind: "instruction" | "fact"; text: string };

/** `builtin`: it comes with Cortex, and its file is in the built-in skills' folder. */
export type SkillInfo = { name: string; description: string; builtin?: boolean };

export type EventData = {
  /**
   * `summary` replaces the history before `keepFrom` (a compaction); without it, only the prefix changes. `memories`, `memoriesMore` and
   * `skills` record exactly what the system text loaded. `auto`: the loop compacted because the context neared the model's window.
   */
  "context.set": { system: string; tools: ToolDef[]; summary?: string; keepFrom?: number; auto?: boolean; memories?: LoadedMemory[]; memoriesMore?: number; skills?: SkillInfo[] };
  /**
   * The task's memories, skills or project changed since its prefix was set: `text` reaches the model after the conversation, so the
   * cached prefix stays as it was; `system` is the prefix that now applies, which the next compaction takes.
   */
  "context.updated": { system: string; text: string; memories: LoadedMemory[]; memoriesMore: number; skills: SkillInfo[] };
  /** `attachments`: files sent with the message, by name in the task's folder; images among them reach a vision model. */
  "message.user": { text: string; requestId: string; attachments?: string[] };
  /**
   * `job` or `child` carries the end of what the notice reports, so the line that started it can show it.
   * `hops`: on a message from another task, how many in a row led to it, each sent on reading the one before.
   */
  notice: { source: NoticeSource; ref?: string; text: string; job?: JobStatus; child?: ChildStatus; nudge?: boolean; oversize?: boolean; schedule?: ScheduleRef; hops?: number };
  /** `contextWindow`: the model's window in tokens, as core knows it when the run starts. */
  "run.started": { runId: string; trigger: RunTrigger; model: string; attended: boolean; contextWindow?: number };
  /** `readSeq`: the last event the step had read, so input that arrived during the step is still answered. `usage`: absent when the step was stopped or failed part way. */
  "message.assistant": { runId: string; text: string; thinking?: string; toolCalls: ToolCall[]; usage?: Usage; readSeq?: number };
  "tool.gated": { callId: string; verdict: Verdict; by: GateBy; reason: string; actionId?: string; target?: GateTarget };
  "tool.started": { callId: string; executionId: string };
  /** `job`: the job this call started. `jobs`: jobs this call saw end. `child`: the child task it started. `image`: an image it read, relative to the task's folder. */
  "tool.finished": {
    callId: string;
    ok: boolean;
    output: string;
    maybeRan?: boolean;
    filesChanged?: string[];
    job?: JobStatus;
    jobs?: JobStatus[];
    child?: ChildStatus;
    image?: string;
  };
  /** `staged`: the action was staged, so approving ran it later with no run, and denying dropped it. */
  "action.settled": { actionId: string; callId: string; decision: Decision; staged?: boolean };
  /** The result of applying a staged call, which ran with no run. */
  "action.applied": { actionId: string; callId: string; ok: boolean; output: string; maybeRan?: boolean; filesChanged?: string[]; job?: JobStatus };
  "run.finished": { runId: string; status: "done" | "error" | "aborted"; error?: string; usage: Usage };
};

export type EventType = keyof EventData;

export type TaskEvent = { [K in EventType]: { seq: number; type: K; data: EventData[K]; at: number } }[EventType];

export type RunTrigger = "message" | "schedule" | "job" | "child" | "task";

export type ToolDef = { name: string; description: string; parameters: Record<string, unknown> };

/** A live frame that is never stored: the model step in progress, or the tail of a running tool's output. `retrying`: why the last try failed and when the next one is. */
export type Delta = { runId: string; text: string; thinking: string; retrying?: { error: string; at: number } | undefined; tool?: { callId: string; output: string } };

/** A schedule's list of what it found, with nothing asked of a model: the list is the result. */
export const listsFound = (n: EventData["notice"]) => !!n.schedule && !n.schedule.instruction;
