import type { SessionMode, SessionStatus, RunTrigger } from "./events.ts";

export interface Session {
  id: string;
  user: string;
  title: string | null;
  status: SessionStatus;
  mode: SessionMode;
  provider: string;
  model: string;
  trigger: RunTrigger;
  // Explicit per-session opt-in for real-browser mode (CDP attach to the
  // user's own logged-in browser) — never auto-detected. See
  // permissions/modes.ts's isRealBrowserActive and app/src/browser/.
  realBrowserEnabled: boolean;
  // Per-session heartbeat opt-in — see scheduler/heartbeat.ts.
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
  mode: string;
  provider: string;
  model: string;
  trigger: string;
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
    mode: row.mode as SessionMode,
    provider: row.provider,
    model: row.model,
    trigger: row.trigger as RunTrigger,
    realBrowserEnabled: row.real_browser_enabled === 1,
    heartbeatEnabled: row.heartbeat_enabled === 1,
    heartbeatIntervalMinutes: row.heartbeat_interval_minutes,
    heartbeatLastFiredAt: row.heartbeat_last_fired_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export * from "./events.ts";
