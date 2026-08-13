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
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export * from "./events.ts";
