// The task log's event types: the only record of what happened in a task. Everything the UI shows is a fold of these.

export type Usage = { input: number; cached: number; output: number };

export type ToolCall = { callId: string; tool: string; args: Record<string, unknown> };

/** Who decided a gate verdict: the mode itself, a user rule, the command parser, the connection rule or the reviewer. */
/** `read`: the call only reads, so nothing weighed it. */
export type GateBy = "read" | "mode" | "rule" | "parser" | "connection" | "reviewer";

/** `stage`: an unattended run records the call for the user to apply later, and goes on without it. */
export type Verdict = "run" | "ask" | "stage" | "deny";

/** How a pending action ended: the user's tap, or the task moving on without it. */
export type Decision = "approved" | "denied" | "expired";

export type JobState = "running" | "done" | "failed" | "stopped" | "lost";

/** A background job as the log knows it: started by a call, ended by a notice or a `job` call. */
export type JobStatus = { id: string; state: JobState; exitCode?: number | null; ms?: number };

export type ChildStatus = { id: string; state: "running" | "done" | "failed" | "stopped" };

export type NoticeSource = "job" | "schedule" | "system" | "child" | "task";

/** A follow-up runs in its task, a watch reads a source, a routine runs in a new task each time. */
export type ScheduleKind = "watch" | "follow-up" | "routine";

/** A source item the noticing pass surfaced, with its one-line reason. */
export type SurfacedItem = { id: string; text: string; reason: string };

/** A schedule as the run it started sees it; posts and notices keep its kind and title even after the row changes. */
export type ScheduleRef = { id: string; kind: ScheduleKind; title: string; instruction: string; filter?: string; items?: SurfacedItem[] };

/** A note loaded into a task's prefix. */
export type LoadedNote = { id: string; kind: "instruction" | "fact"; text: string };

export type SkillInfo = { name: string; description: string };

/** `label` and `title` head the post (`watch · Inbox · 14:02`); `taskId` links the run it reports; `items` are a watch's matches, shown as plain text. */
export type PostData = { text: string; items?: string[]; label: ScheduleKind | "note"; title: string; scheduleId?: string; taskId?: string; notify: boolean };

export type EventData = {
  /**
   * `summary` replaces the history before `keepFrom` (a compaction); without it, only the prefix changes. `notes`, `notesMore` and
   * `skills` record exactly what the system text loaded. `auto`: the loop compacted because the context neared the model's window.
   */
  "context.set": { system: string; tools: ToolDef[]; summary?: string; keepFrom?: number; auto?: boolean; notes?: LoadedNote[]; notesMore?: number; skills?: SkillInfo[] };
  /**
   * The task's notes, skills or project changed since its prefix was set: `text` reaches the model after the conversation, so the
   * cached prefix stays as it was; `system` is the prefix that now applies, which the next compaction takes.
   */
  "context.updated": { system: string; text: string; notes: LoadedNote[]; notesMore: number; skills: SkillInfo[] };
  /** `attachments`: files sent with the message, by name in the task's folder; images among them reach a vision model. */
  "message.user": { text: string; requestId: string; attachments?: string[] };
  /** `job` or `child` carries the end of what the notice reports, so the line that started it can show it. */
  notice: { source: NoticeSource; ref?: string; text: string; job?: JobStatus; child?: ChildStatus; nudge?: boolean; schedule?: ScheduleRef };
  /** `contextWindow`: the model's window in tokens, as core knows it when the run starts. */
  "run.started": { runId: string; trigger: RunTrigger; model: string; attended: boolean; contextWindow?: number };
  /** `readSeq`: the last event the step had read, so input that arrived during the step is still answered. */
  "message.assistant": { runId: string; text: string; thinking?: string; toolCalls: ToolCall[]; usage: Usage; readSeq?: number };
  "tool.gated": { callId: string; verdict: Verdict; by: GateBy; reason: string; actionId?: string };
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
  /** `staged`: the action was staged, so approved means Apply and denied means Discard. */
  "action.settled": { actionId: string; callId: string; decision: Decision; note?: string; staged?: boolean };
  /** The result of applying a staged call, which ran with no run. */
  "action.applied": { actionId: string; callId: string; ok: boolean; output: string; maybeRan?: boolean; filesChanged?: string[] };
  /** A post on Home, in the log of the task that holds its feed. */
  post: PostData;
  "run.finished": { runId: string; status: "done" | "error" | "aborted"; error?: string; usage: Usage };
};

export type EventType = keyof EventData;

export type TaskEvent = { [K in EventType]: { seq: number; type: K; data: EventData[K]; at: number } }[EventType];

export type RunTrigger = "message" | "schedule" | "job" | "child" | "task";

export type ToolDef = { name: string; description: string; parameters: Record<string, unknown> };

/** A live frame that is never stored: the model step in progress, or the tail of a running tool's output. */
export type Delta = { runId: string; text: string; thinking: string; tool?: { callId: string; output: string } };
