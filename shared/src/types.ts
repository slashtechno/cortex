import type { SessionMode, SessionStatus, RunTrigger, AttachmentKind } from "./events.ts";

export interface Session {
  id: string;
  user: string;
  title: string | null;
  status: SessionStatus;
  mode: SessionMode;
  provider: string;
  model: string;
  // Passed straight through to the model call (see run/loop.ts) when set — valid values are
  // per-model (models/discovery.ts's ModelCapabilities.reasoningEffortOptions), so not an enum
  // here. null means "don't send a reasoning-effort option at all."
  reasoningEffort: string | null;
  trigger: RunTrigger;
  // Explicit per-session opt-in for real-browser mode (CDP attach to the
  // user's own logged-in browser) — never auto-detected. See
  // permissions/modes.ts's isRealBrowserActive and app/src/browser/.
  realBrowserEnabled: boolean;
  // Per-session heartbeat opt-in — see scheduler/heartbeat.ts.
  heartbeatEnabled: boolean;
  heartbeatIntervalMinutes: number;
  heartbeatLastFiredAt: string | null;
  // Set by POST /sessions/:id/undo, cleared by /redo or by the next committed edit/retry —
  // "last event to keep visible" while a single-level undo is pending. null = nothing pending.
  revertedToSeq: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface SessionRow {
  id: string;
  user: string;
  title: string | null;
  status: string;
  mode: string;
  provider: string;
  model: string;
  reasoning_effort: string | null;
  trigger: string;
  real_browser_enabled: number;
  heartbeat_enabled: number;
  heartbeat_interval_minutes: number;
  heartbeat_last_fired_at: string | null;
  reverted_to_seq: number | null;
  created_at: string;
  updated_at: string;
}

export function rowToSession(row: SessionRow): Session {
  return {
    id: row.id,
    user: row.user,
    title: row.title,
    status: row.status as SessionStatus,
    mode: row.mode as SessionMode,
    provider: row.provider,
    model: row.model,
    reasoningEffort: row.reasoning_effort,
    trigger: row.trigger as RunTrigger,
    realBrowserEnabled: row.real_browser_enabled === 1,
    heartbeatEnabled: row.heartbeat_enabled === 1,
    heartbeatIntervalMinutes: row.heartbeat_interval_minutes,
    heartbeatLastFiredAt: row.heartbeat_last_fired_at,
    revertedToSeq: row.reverted_to_seq,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// One entry per file under a session's data dir (data/session-data/<sessionId>/)
// — both human uploads and agent-written files live there and are listed
// together, since the files panel doesn't distinguish who created a file.
export interface SessionFileMeta {
  path: string; // relative to the session's data dir, e.g. "uploads/report.pdf" or "logo.svg"
  kind: AttachmentKind;
  size: number;
  createdBy: "user" | "agent";
  updatedAt: string;
}

export * from "./events.ts";
