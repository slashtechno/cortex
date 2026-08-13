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

const base = <T extends z.ZodRawShape>(type: string, shape: T) =>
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
});

export const AssistantDeltaEvent = base("assistant.delta", {
  text: z.string(),
});

export const AssistantMessageEvent = base("assistant.message", {
  text: z.string(),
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
});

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
});

export const EventPayload = z.discriminatedUnion("type", [
  UserMessageEvent,
  AssistantDeltaEvent,
  AssistantMessageEvent,
  ToolCallEvent,
  ToolResultEvent,
  ApprovalRequestedEvent,
  ApprovalDecidedEvent,
  SessionStatusChangedEvent,
  SessionInterruptedEvent,
  ProcessSpawnedEvent,
  ErrorEvent,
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
