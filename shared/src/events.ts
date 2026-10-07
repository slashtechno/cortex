// Event payload shapes for the events table: one append-only row per event, `type` selects the shape.
// Dependency-free (zod only) so both app and web can import it.

import { z } from "zod";

// IDLE: a new session with no messages is neither running nor finished.
export const SessionStatus = z.enum([
  "IDLE",
  "RUNNING",
  "WAITING_FOR_CONFIRMATION",
  "FINISHED",
  "ERROR",
]);
export type SessionStatus = z.infer<typeof SessionStatus>;

export const RunTrigger = z.enum(["chat", "scheduled", "heartbeat"]);
export type RunTrigger = z.infer<typeof RunTrigger>;

// `Type` is a generic so z.literal keeps the literal; a plain `string` would stop switches on `EventPayload["type"]` from narrowing.
const base = <Type extends string, T extends z.ZodRawShape>(type: Type, shape: T) =>
  z.object({ type: z.literal(type), ...shape });

export const AttachmentKind = z.enum(["image", "pdf", "text", "other"]);
export type AttachmentKind = z.infer<typeof AttachmentKind>;

// Enough to re-derive the model content block at replay time, never the file's bytes. relPath is workspace-relative.
export const AttachmentMeta = z.object({
  filename: z.string(),
  relPath: z.string(),
  kind: AttachmentKind,
  size: z.number(),
});
export type AttachmentMeta = z.infer<typeof AttachmentMeta>;

export const UserMessageEvent = base("user.message", {
  text: z.string(),
  attachments: z.array(AttachmentMeta).optional(),
  // True when appended while the session was already RUNNING (it steered an in-flight turn). Absent otherwise.
  interrupted: z.boolean().optional(),
  // Who authored this message; absent means "user". "heartbeat" and "scheduled" are scheduler-written,
  // "continuation" is run/continuation.ts's nudge. The UI renders non-user sources as system notices.
  source: z.enum(["user", "heartbeat", "scheduled", "continuation"]).optional(),
  // How late a scheduled fire is against the job's nextRunAt (e.g. "7h 12m"); set only past a lateness threshold.
  lateBy: z.string().optional(),
  // Client-generated id of the POST that created this message; a retry carrying it is acknowledged without a second event.
  requestId: z.string().optional(),
});

// `ephemeral: true` tags streaming deltas, which are deleted once the turn's durable event lands.
const ephemeral = <Type extends string, T extends z.ZodRawShape>(type: Type, shape: T) =>
  z.object({ type: z.literal(type), ephemeral: z.literal(true), ...shape });

export const AssistantDeltaEvent = ephemeral("assistant.delta", {
  text: z.string(),
});

export const AssistantMessageEvent = base("assistant.message", {
  text: z.string(),
  // The provider's reported token usage for the request that produced this message; absent when it reports none.
  usage: z
    .object({
      inputTokens: z.number().optional(),
      outputTokens: z.number().optional(),
      totalTokens: z.number().optional(),
    })
    .optional(),
});

// Streaming counterpart to assistant.reasoning; deleted once the turn's assistant.reasoning lands.
export const AssistantReasoningDeltaEvent = ephemeral("assistant.reasoning_delta", {
  text: z.string(),
});

// The model's reasoning trace for one turn. Display-only: buildMessages never replays it into model context.
// elapsedMs is computed server-side and stored here because the deltas are deleted, so a client-derived value would differ live vs. after reload.
export const AssistantReasoningEvent = base("assistant.reasoning", {
  text: z.string(),
  elapsedMs: z.number().optional(),
});

// "sandboxed": effects stay inside the session's sandbox, no gate. "egress": crosses the network boundary, classified before it runs.
export const ToolTrust = z.enum(["sandboxed", "egress"]);
export type ToolTrust = z.infer<typeof ToolTrust>;

export const ToolCallEvent = base("tool.call", {
  callId: z.string(),
  toolName: z.string(),
  args: z.unknown(),
  trust: ToolTrust,
});

export const ToolResultEvent = base("tool.result", {
  callId: z.string(),
  result: z.unknown(),
  isError: z.boolean().default(false),
});

// Raised for an "egress" call the classifier flagged, or for any tool marked alwaysRequiresHuman.
export const ApprovalRequestedEvent = base("approval.requested", {
  callId: z.string(),
  toolName: z.string(),
  args: z.unknown(),
  reason: z.string(),
  // Groups sibling approvals from one scheduled job run for batch approval.
  jobId: z.string().optional(),
  // Copied from the ToolDef; batch approval skips these (e.g. a browser takeover).
  alwaysRequiresHuman: z.boolean().optional(),
});
export type ApprovalRequestedEvent = z.infer<typeof ApprovalRequestedEvent>;

// No approval scope: every egress call is classified on its own content, so one approval never covers the next.
export const ApprovalDecidedEvent = base("approval.decided", {
  callId: z.string(),
  approved: z.boolean(),
});

// A sandbox command was blocked from a host off the egress allowlist; raised once per session and host.
export const EgressDeniedEvent = base("egress.denied", { host: z.string(), port: z.number() });

// The user's answer: allow the host until a run of the chat ends, add it to the allowlist, or reject it.
export const EgressDecidedEvent = base("egress.decided", {
  host: z.string(),
  decision: z.enum(["once", "always", "reject"]),
});

export const SessionStatusChangedEvent = base("session.status_changed", {
  from: SessionStatus.nullable(),
  to: SessionStatus,
});

export const SessionInterruptedEvent = base("session.interrupted", {
  reason: z.string(),
});

export const ProcessSpawnedEvent = base("process.spawned", {
  processId: z.string(),
  pid: z.number(),
  command: z.string(),
});

export const ErrorEvent = base("error", {
  message: z.string(),
  // True for a transient failure the model call's own retries gave up on; the scheduler uses it to decide on a same-day retry.
  retryable: z.boolean().optional(),
});

export const ArtifactKind = z.enum(["mermaid", "html", "svg", "markdown"]);
export type ArtifactKind = z.infer<typeof ArtifactKind>;

// `content` is inline (render_artifact); `path` references a file under the session's data dir.
// Exactly one is set; the two call sites enforce it, not this schema.
export const ArtifactEvent = base("artifact", {
  kind: ArtifactKind,
  title: z.string().optional(),
  content: z.string().optional(),
  path: z.string().optional(),
});

// Replaces everything through `throughSeq` with `summary` as model context. The event log is untouched.
export const HistoryCompactedEvent = base("history.compacted", {
  summary: z.string(),
  throughSeq: z.number(),
});

// Appended when an edit or retry discards events after `afterSeq`. It takes a seq above everything it
// discarded, so a viewer still holding those rows receives it and drops them.
export const HistoryTruncatedEvent = base("history.truncated", { afterSeq: z.number() });

// Raised by appendEvent when it redacts a vault value from a payload; carries names only, never the value.
export const SecretLeakBlockedEvent = base("secret.leak_blocked", { names: z.array(z.string()) });

// Audit trail for each getSecret()/getOptionalSecret() resolution; the Vault page shows which skill used a key and when.
export const SecretUsedEvent = base("secret.used", { name: z.string(), skill: z.string() });

export const EventPayload = z.discriminatedUnion("type", [
  UserMessageEvent,
  AssistantDeltaEvent,
  AssistantMessageEvent,
  AssistantReasoningDeltaEvent,
  AssistantReasoningEvent,
  ToolCallEvent,
  ToolResultEvent,
  ApprovalRequestedEvent,
  ApprovalDecidedEvent,
  EgressDeniedEvent,
  EgressDecidedEvent,
  SessionStatusChangedEvent,
  SessionInterruptedEvent,
  ProcessSpawnedEvent,
  ErrorEvent,
  ArtifactEvent,
  HistoryCompactedEvent,
  HistoryTruncatedEvent,
  SecretLeakBlockedEvent,
  SecretUsedEvent,
]);
export type EventPayload = z.infer<typeof EventPayload>;
export type EventType = EventPayload["type"];

export interface EventRow {
  session_id: string;
  seq: number;
  type: EventType;
  payload: string; // JSON-encoded EventPayload
  ts: string;
}

export interface Event {
  sessionId: string;
  seq: number;
  ts: string;
  payload: EventPayload;
}
