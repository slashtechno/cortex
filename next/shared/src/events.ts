// The task log's event types: the only record of what happened in a task. Everything the UI shows is a fold of these.

export type Usage = { input: number; cached: number; output: number };

export type ToolCall = { callId: string; tool: string; args: Record<string, unknown> };

export type EventData = {
  "context.set": { system: string; tools: ToolDef[]; summary?: string };
  "message.user": { text: string; requestId: string };
  notice: { source: "job" | "wake" | "system"; ref?: string; text: string };
  "run.started": { runId: string; trigger: RunTrigger; model: string; attended: boolean };
  "message.assistant": { runId: string; text: string; thinking?: string; toolCalls: ToolCall[]; usage: Usage };
  "tool.finished": { callId: string; ok: boolean; output: string; maybeRan?: boolean };
  "run.finished": { runId: string; status: "done" | "error" | "aborted"; error?: string; usage: Usage };
};

export type EventType = keyof EventData;

export type TaskEvent = { [K in EventType]: { seq: number; type: K; data: EventData[K]; at: number } }[EventType];

export type RunTrigger = "message" | "wake" | "job" | "action" | "resume";

export type ToolDef = { name: string; description: string; parameters: Record<string, unknown> };

/** A live frame that is never stored: the text of the model step in progress. */
export type Delta = { runId: string; text: string; thinking: string };
