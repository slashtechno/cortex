// The outlive-the-turn primitive's bookkeeping (ARCHITECTURE.md's "The
// outlive-the-turn primitive" section): exec/src/run.ts's runDetached()
// already returns a handle immediately, but nothing wrote it anywhere — the
// `processes` table and `process.spawned` event existed only in schema.sql
// and the plan. This is that missing write path.
import { db } from "./client.ts";

export interface ProcessRecord {
  id: string;
  sessionId: string;
  pid: number;
  command: string;
  startedAt: string;
  endedAt: string | null;
}

interface ProcessRow {
  id: string;
  session_id: string;
  pid: number;
  command: string;
  started_at: string;
  ended_at: string | null;
}

function rowToProcess(row: ProcessRow): ProcessRecord {
  return {
    id: row.id,
    sessionId: row.session_id,
    pid: row.pid,
    command: row.command,
    startedAt: row.started_at,
    endedAt: row.ended_at,
  };
}

export function recordProcess(sessionId: string, execId: string, pid: number, command: string): ProcessRecord {
  const now = new Date().toISOString();
  db.query(
    "INSERT INTO processes (id, session_id, pid, command, started_at, ended_at) VALUES (?, ?, ?, ?, ?, NULL)"
  ).run(execId, sessionId, pid, command, now);
  return { id: execId, sessionId, pid, command, startedAt: now, endedAt: null };
}

export function listProcesses(sessionId: string): ProcessRecord[] {
  return db
    .query<ProcessRow, [string]>("SELECT * FROM processes WHERE session_id = ? ORDER BY started_at DESC")
    .all(sessionId)
    .map(rowToProcess);
}

export function markProcessEnded(execId: string): void {
  db.query("UPDATE processes SET ended_at = ? WHERE id = ? AND ended_at IS NULL").run(
    new Date().toISOString(),
    execId
  );
}
