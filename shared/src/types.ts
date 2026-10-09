import type { SessionStatus, RunTrigger, AttachmentKind } from "./events.ts";

export interface Session {
  id: string;
  user: string;
  title: string | null;
  status: SessionStatus;
  provider: string;
  model: string;
  // Valid values are per-model, so not an enum. null omits the option from the model call.
  reasoningEffort: string | null;
  trigger: RunTrigger;
  // Set when this session is one firing of a scheduled job; the sidebar and approvals group by it.
  jobId: string | null;
  // Per-session opt-in for the user's own logged-in browser (CDP attach); never auto-detected.
  realBrowserEnabled: boolean;
  heartbeatEnabled: boolean;
  heartbeatIntervalMinutes: number;
  heartbeatLastFiredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SessionRow {
  id: string;
  user: string;
  title: string | null;
  status: string;
  provider: string;
  model: string;
  reasoning_effort: string | null;
  trigger: string;
  job_id: string | null;
  real_browser_enabled: number;
  heartbeat_enabled: number;
  heartbeat_interval_minutes: number;
  heartbeat_last_fired_at: string | null;
  created_at: string;
  updated_at: string;
}

export function rowToSession(row: SessionRow): Session {
  return {
    id: row.id,
    user: row.user,
    title: row.title,
    status: row.status as SessionStatus,
    provider: row.provider,
    model: row.model,
    reasoningEffort: row.reasoning_effort,
    trigger: row.trigger as RunTrigger,
    jobId: row.job_id,
    realBrowserEnabled: row.real_browser_enabled === 1,
    heartbeatEnabled: row.heartbeat_enabled === 1,
    heartbeatIntervalMinutes: row.heartbeat_interval_minutes,
    heartbeatLastFiredAt: row.heartbeat_last_fired_at,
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
export * from "./chatView.ts";
