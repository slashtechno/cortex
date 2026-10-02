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
  // Who/what authored this message. Absent means "user" (a person typed it) — the only value
  // every message recorded before this field existed can safely be treated as. "heartbeat" is
  // scheduler/heartbeat.ts's synthetic nudge; "scheduled" is a routine's own goal text firing on
  // its cron (scheduler/tick.ts). The UI (web/app/lib/chatReducer) uses this to render a
  // heartbeat wakeup as a system notice instead of drawing it as the user's own words.
  // "continuation" is run/continuation.ts's nudge after a text-only stop judged unfinished.
  source: z.enum(["user", "heartbeat", "scheduled", "continuation"]).optional(),
  // How late a scheduled fire is against the job's own nextRunAt, as a short human string (e.g.
  // "7h 12m") — set only past a lateness threshold (scheduler/tick.ts). Lets a catch-up run (a
  // 7am briefing firing at 2pm) know it's late without being told what to do about it; absent
  // means "on time" or not a scheduled message.
  lateBy: z.string().optional(),
});

// `ephemeral: true` is the type-level enforcement for the live/reload bug class this rewrite
// exists to close (see AssistantReasoningEvent below): every delta/streaming payload is tagged
// with this literal, and DurableEventPayload (bottom of file) is defined as Exclude<EventPayload,
// {ephemeral: true}> — so a function typed to accept only DurableEventPayload cannot be called
// with a delta event's payload at all. Any code computing a value that gets stored on a durable
// event (a duration, a count, anything derived) should take DurableEventPayload, not EventPayload
// — that's what makes "derive X from a delta" fail to compile instead of failing at reload time.
const ephemeral = <Type extends string, T extends z.ZodRawShape>(type: Type, shape: T) =>
  z.object({ type: z.literal(type), ephemeral: z.literal(true), ...shape });

export const AssistantDeltaEvent = ephemeral("assistant.delta", {
  text: z.string(),
});

export const AssistantMessageEvent = base("assistant.message", {
  text: z.string(),
  // The provider's own reported token usage for the request that produced this message — real,
  // not the char/4 estimate run/messages.ts falls back to elsewhere. Captured once from
  // streamText's "finish" chunk and stored directly here (run/loop.ts), same "compute once
  // server-side, never re-derive client-side" precedent as assistant.reasoning's elapsedMs.
  // Absent when a provider doesn't report usage (rare, but not universal).
  usage: z
    .object({
      inputTokens: z.number().optional(),
      outputTokens: z.number().optional(),
      totalTokens: z.number().optional(),
    })
    .optional(),
});

// Streaming counterpart to assistant.reasoning, mirroring assistant.delta/assistant.message's
// split — deleted once the turn's assistant.reasoning event lands (see db/events.ts's
// deleteDeltaRange), kept only so a reconnecting SSE client can replay an in-flight trace.
export const AssistantReasoningDeltaEvent = ephemeral("assistant.reasoning_delta", {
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

// trust replaces the old free-form `capability: string | null` bucket. Every tool is either
// "sandboxed" (its effects stay inside the session's own disposable sandbox — no gate) or
// "egress" (it crosses the sandbox's network boundary with a real-world effect — classified on
// destination+payload before it runs). See app/src/run/loop.ts's ToolDef and
// app/src/permissions/tiers.ts.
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

// Raised either for an "egress" tool call the classifier flagged, or for a tool marked
// alwaysRequiresHuman regardless of trust tier (see app/src/permissions/tiers.ts's
// checkPermission) — a plain sandboxed tool never produces this event otherwise.
export const ApprovalRequestedEvent = base("approval.requested", {
  callId: z.string(),
  toolName: z.string(),
  args: z.unknown(),
  reason: z.string(),
  // Groups this approval with sibling approvals from the same scheduled job run, so the UI can
  // batch-approve N pending calls from one recurring job instead of showing N separate cards.
  jobId: z.string().optional(),
  // Carried straight from the ToolDef, not re-derived — batch-approve UIs use this (not a
  // hardcoded tool name) to exclude an approval that needs a human physically driving the
  // session (e.g. a browser takeover) from a bulk "approve all"/"deny all" decision.
  alwaysRequiresHuman: z.boolean().optional(),
});
export type ApprovalRequestedEvent = z.infer<typeof ApprovalRequestedEvent>;

// No approval `scope` (once vs. session) under the tier model: every tier-3 call is classified on
// its own content, so approving one send doesn't imply anything about the next one's content.
export const ApprovalDecidedEvent = base("approval.decided", {
  callId: z.string(),
  approved: z.boolean(),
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

// Raised by db/events.ts's appendEvent when scrubSecrets redacts a vault value out of a durable
// payload before insert — names only, never the value that was caught (see scrubSecrets.ts).
export const SecretLeakBlockedEvent = base("secret.leak_blocked", { names: z.array(z.string()) });

// Audit trail for every successful getSecret()/getOptionalSecret() resolution (skills/getSecret.ts)
// — pure addition, no gating. Lets the Vault page show which skill used a key and when.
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
  SessionStatusChangedEvent,
  SessionInterruptedEvent,
  ProcessSpawnedEvent,
  ErrorEvent,
  ArtifactEvent,
  HistoryCompactedEvent,
  SecretLeakBlockedEvent,
  SecretUsedEvent,
]);
export type EventPayload = z.infer<typeof EventPayload>;
export type EventType = EventPayload["type"];

// See the `ephemeral` helper above: this excludes every delta/streaming payload, so a function
// that only makes sense against durable state (persisted UI derivations, replay-context building)
// can declare its parameter as DurableEventPayload and have the compiler reject a delta event
// passed in by mistake, instead of the mistake only surfacing as a live/reload mismatch later.
export type DurableEventPayload = Exclude<EventPayload, { ephemeral: true }>;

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
