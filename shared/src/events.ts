// Event payload shapes for the events table (see claude-plans/wise-napping-island.md).
// One append-only row per event; `type` selects which payload shape applies.
// Kept dependency-free (zod only) so both app and web can import it.

import { z } from "zod";

// IDLE is deliberately not terminal — a freshly-created session with no
// messages yet isn't "running" (nothing to run) but isn't "finished" either
// (a false-positive read on a fresh session). Caught via real browser
// testing: createSession previously defaulted straight to RUNNING, which
// misrepresented a brand-new empty session as actively working.
export const SessionStatus = z.enum([
  "IDLE",
  "RUNNING",
  "WAITING_FOR_CONFIRMATION",
  "PAUSED",
  "FINISHED",
  "ERROR",
]);
export type SessionStatus = z.infer<typeof SessionStatus>;

export const SessionMode = z.enum(["basic", "ask", "dangerous"]);
export type SessionMode = z.infer<typeof SessionMode>;

export const RunTrigger = z.enum(["chat", "scheduled", "heartbeat"]);
export type RunTrigger = z.infer<typeof RunTrigger>;

// Type is a generic parameter (not `string`), so z.literal captures the
// actual literal instead of widening it — without this, every payload's
// `type` field infers as plain `string`, and switching on `EventPayload["type"]`
// anywhere (run/messages.ts, run/resume.ts, db/events.ts) fails to narrow
// the union at all.
const base = <Type extends string, T extends z.ZodRawShape>(type: Type, shape: T) =>
  z.object({ type: z.literal(type), ...shape });

export const AttachmentKind = z.enum(["image", "pdf", "text", "other"]);
export type AttachmentKind = z.infer<typeof AttachmentKind>;

// Just enough to re-derive the model content block at replay time (see
// app/src/run/messages.ts) — never the file's bytes. relPath is workspace-
// relative (shared volume, see app/src/attachments/attachments.ts).
export const AttachmentMeta = z.object({
  filename: z.string(),
  relPath: z.string(),
  kind: AttachmentKind,
  size: z.number(),
});
export type AttachmentMeta = z.infer<typeof AttachmentMeta>;

export const UserMessageEvent = base("user.message", {
  text: z.string(),
  // Optional: absent on every user.message recorded before this field
  // existed, and on messages sent with no attachment.
  attachments: z.array(AttachmentMeta).optional(),
  // True when this message was appended while the session was already RUNNING — i.e. it
  // steered an in-flight turn rather than starting a fresh one. Absent (not false) on every
  // message that started a run and on every message recorded before this field existed.
  interrupted: z.boolean().optional(),
});

export const AssistantDeltaEvent = base("assistant.delta", {
  text: z.string(),
});

export const AssistantMessageEvent = base("assistant.message", {
  text: z.string(),
});

// Streaming counterpart to assistant.reasoning, mirroring assistant.delta/assistant.message's
// split — deleted once the turn's assistant.reasoning event lands (see db/events.ts's
// deleteDeltaRange), kept only so a reconnecting SSE client can replay an in-flight trace.
export const AssistantReasoningDeltaEvent = base("assistant.reasoning_delta", {
  text: z.string(),
});

// The model's reasoning/thinking trace for one turn, durable like assistant.message — but never
// replayed back into model context by buildMessages (run/messages.ts falls through to `default`
// for any type it doesn't explicitly handle): round-tripping reasoning verbatim is provider-
// specific (e.g. Anthropic requires an exact encrypted signature) and Cortex is provider-agnostic,
// so this is display-only, sent to the model fresh each turn rather than replayed.
//
// elapsedMs is computed once, server-side, from real wall-clock timing (see run/loop.ts) and
// stored directly on this durable event — NOT re-derived client-side from assistant.reasoning_delta
// timestamps, since those rows are deleted once the turn lands (see db/events.ts's
// deleteDeltaRange). Re-deriving it from deltas would make the UI show a different "thought for
// Ns" live (deltas still present) vs. after a reload (deltas gone) — the exact live/reload
// disagreement this event log's design exists to rule out.
export const AssistantReasoningEvent = base("assistant.reasoning", {
  text: z.string(),
  elapsedMs: z.number().optional(),
});

export const ToolCallEvent = base("tool.call", {
  callId: z.string(),
  toolName: z.string(),
  args: z.unknown(),
  capability: z.string().nullable(),
});

export const ToolResultEvent = base("tool.result", {
  callId: z.string(),
  result: z.unknown(),
  isError: z.boolean().default(false),
});

export const ApprovalRequestedEvent = base("approval.requested", {
  callId: z.string(),
  capability: z.string(),
  toolName: z.string(),
  args: z.unknown(),
  // Absent on approvals gated purely by mode/unapproved-capability (no classifier ran) and on
  // every event recorded before this field existed.
  reason: z.string().optional(),
});
export type ApprovalRequestedEvent = z.infer<typeof ApprovalRequestedEvent>;

export const ApprovalDecidedEvent = base("approval.decided", {
  callId: z.string(),
  approved: z.boolean(),
  scope: z.enum(["once", "session"]),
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
  // True for a transient/network-shaped failure the model call's own retries already gave up
  // on (AI_APICallError.isRetryable) — lets the scheduler decide whether a same-day retry is
  // worth attempting, vs. a real failure (bad prompt, auth, tool error) retrying won't fix.
  retryable: z.boolean().optional(),
});

export const ArtifactKind = z.enum(["mermaid", "html", "svg", "markdown"]);
export type ArtifactKind = z.infer<typeof ArtifactKind>;

// Two ways an artifact reaches this event: `content` is inline (render_artifact
// — mermaid/small previews that don't need a durable file, delivered over the
// same event log/SSE tail as every other message) or `path` is a reference to
// a file already written under the session's data dir (session_files_write's
// display:true — the event just points at it, the panel/card fetches bytes
// via the session-files serving route). Exactly one is set; enforced by the
// two call sites (tools/artifacts.ts, tools/sessionFiles.ts), not by this
// schema, the same way attachments' optional fields aren't cross-validated
// here either.
export const ArtifactEvent = base("artifact", {
  kind: ArtifactKind,
  title: z.string().optional(),
  content: z.string().optional(),
  path: z.string().optional(),
});

// Written once per manual compaction (routes/chat.ts's POST /sessions/:id/compact) — replaces
// everything through `throughSeq` with `summary` as model context (see run/messages.ts's
// buildMessages). The full event log is untouched; this only changes what gets sent to the
// model, never what the UI shows on scroll-back.
export const HistoryCompactedEvent = base("history.compacted", {
  summary: z.string(),
  throughSeq: z.number(),
});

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
  SessionStatusChangedEvent,
  SessionInterruptedEvent,
  ProcessSpawnedEvent,
  ErrorEvent,
  ArtifactEvent,
  HistoryCompactedEvent,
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
