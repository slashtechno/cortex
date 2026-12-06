// Job rows: a background command owned by a task, from start to the notice that it ended. An app is a job with `keep`, a `name` and a `port`.
import type { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import type { JobState } from "@cortex/shared";
import { newId } from "./db.ts";

export type Job = {
  id: string;
  projectId: string;
  taskId: string | null;
  command: string;
  state: JobState;
  exitCode: number | null;
  logPath: string;
  logBytes: number;
  notified: boolean;
  modelCursor: number;
  uiCursor: number;
  stopReason: string | null;
  startedAt: number;
  finishedAt: number | null;
  name: string | null;
  port: number | null;
  keep: boolean;
  /** An app's HTTPS port on the Tailscale apps sidecar, set when it is marked and kept for its life. */
  tsPort: number | null;
  restarts: number;
  secrets: string[];
  /** A running app is stopped at this time; an ended job's row is deleted at it. */
  expiresAt: number | null;
};

type JobRow = {
  id: string;
  project_id: string;
  task_id: string | null;
  command: string;
  state: JobState;
  exit_code: number | null;
  log_path: string;
  log_bytes: number;
  notified: number;
  model_cursor: number;
  ui_cursor: number;
  stop_reason: string | null;
  started_at: number;
  finished_at: number | null;
  name: string | null;
  port: number | null;
  keep: number;
  ts_port: number | null;
  restarts: number;
  secrets: string;
  expires_at: number | null;
};

const toJob = (r: JobRow): Job => ({
  id: r.id,
  projectId: r.project_id,
  taskId: r.task_id,
  command: r.command,
  state: r.state,
  exitCode: r.exit_code,
  logPath: r.log_path,
  logBytes: r.log_bytes,
  notified: !!r.notified,
  modelCursor: r.model_cursor,
  uiCursor: r.ui_cursor,
  stopReason: r.stop_reason,
  startedAt: r.started_at,
  finishedAt: r.finished_at,
  name: r.name,
  port: r.port,
  keep: !!r.keep,
  tsPort: r.ts_port,
  restarts: r.restarts,
  secrets: JSON.parse(r.secrets),
  expiresAt: r.expires_at,
});

/** Tailnet app ports start past 10000, the last port Funnel can use. */
export const TS_PORT_FIRST = 10_001;

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export type AppSession = { id: string; jobId: string; host: string; expiresAt: number };

export function createJobRows(db: Database, now: () => number, changed: (resource: "job", id: string) => void) {
  const job = (id: string): Job | null => {
    const r = db.query<JobRow, [string]>("SELECT * FROM jobs WHERE id = ?").get(id);
    return r ? toJob(r) : null;
  };
  return {
    job,

    createJob(o: { id: string; projectId: string; taskId: string; command: string; logPath: string; startedAt?: number; secrets?: string[] }): Job {
      db.run("INSERT INTO jobs (id, project_id, task_id, command, log_path, started_at, secrets) VALUES (?, ?, ?, ?, ?, ?, ?)", [
        o.id,
        o.projectId,
        o.taskId,
        o.command,
        o.logPath,
        o.startedAt ?? now(),
        JSON.stringify(o.secrets ?? []),
      ]);
      changed("job", o.id);
      return job(o.id)!;
    },

    /** Newest first. */
    jobs(o: { taskId?: string; state?: JobState } = {}): Job[] {
      const where = [o.taskId ? "task_id = $task" : "", o.state ? "state = $state" : ""].filter(Boolean).join(" AND ");
      return db
        .query<JobRow, Record<string, string>>(`SELECT * FROM jobs ${where ? `WHERE ${where}` : ""} ORDER BY started_at DESC`)
        .all({ ...(o.taskId ? { task: o.taskId } : {}), ...(o.state ? { state: o.state } : {}) })
        .map(toJob);
    },

    /** Records how a running job ended; false when it had already ended. */
    endJob(id: string, o: { state: Exclude<JobState, "running">; exitCode: number | null; logBytes?: number; expiresAt: number }): boolean {
      const changes = db.run("UPDATE jobs SET state = ?, exit_code = ?, log_bytes = coalesce(?, log_bytes), finished_at = ?, expires_at = ? WHERE id = ? AND state = 'running'", [
        o.state,
        o.exitCode,
        o.logBytes ?? null,
        now(),
        o.expiresAt,
        id,
      ]).changes;
      if (changes) changed("job", id);
      return changes > 0;
    },

    /** Marks the task as told; false when it already was. */
    markNotified(id: string): boolean {
      return db.run("UPDATE jobs SET notified = 1 WHERE id = ? AND notified = 0", [id]).changes > 0;
    },

    setJob(id: string, patch: Partial<Pick<Job, "logBytes" | "modelCursor" | "uiCursor" | "stopReason">>) {
      const cols: Record<string, string> = { logBytes: "log_bytes", modelCursor: "model_cursor", uiCursor: "ui_cursor", stopReason: "stop_reason" };
      const keys = Object.keys(patch) as (keyof typeof patch)[];
      if (!keys.length) return;
      db.run(`UPDATE jobs SET ${keys.map((k) => `${cols[k]} = ?`).join(", ")} WHERE id = ?`, [...keys.map((k) => patch[k] ?? null), id]);
      changed("job", id);
    },

    /** Removes finished jobs past their expiry; their log files go at the next reconcile. */
    deleteExpiredJobs(): string[] {
      const ids = db
        .query<{ id: string }, [number]>("DELETE FROM jobs WHERE state != 'running' AND keep = 0 AND expires_at <= ? RETURNING id")
        .all(now())
        .map((r) => r.id);
      for (const id of ids) changed("job", id);
      return ids;
    },

    /** Marks a running job as an app, giving it the lowest free tailnet port once; false when it is not running. Throws on a name another app holds. */
    markApp(id: string, o: { name: string; port: number; expiresAt: number }): boolean {
      const n = db.run(
        `UPDATE jobs SET keep = 1, name = ?, port = ?, expires_at = ?, restarts = 0,
           ts_port = coalesce(ts_port, (SELECT min(p) FROM (SELECT ${TS_PORT_FIRST} AS p UNION SELECT ts_port + 1 FROM jobs WHERE ts_port IS NOT NULL)
             WHERE p NOT IN (SELECT ts_port FROM jobs WHERE ts_port IS NOT NULL)))
         WHERE id = ? AND state = 'running'`,
        [o.name, o.port, o.expiresAt, id],
      ).changes;
      if (n) changed("job", id);
      return n === 1;
    },

    /** Every app, newest first. */
    apps(): Job[] {
      return db.query<JobRow, []>("SELECT * FROM jobs WHERE keep = 1 ORDER BY started_at DESC").all().map(toJob);
    },

    appByName(name: string): Job | null {
      const r = db.query<JobRow, [string]>("SELECT * FROM jobs WHERE keep = 1 AND name = ?").get(name);
      return r ? toJob(r) : null;
    },

    appByTailnetPort(port: number): Job | null {
      const r = db.query<JobRow, [number]>("SELECT * FROM jobs WHERE keep = 1 AND ts_port = ?").get(port);
      return r ? toJob(r) : null;
    },

    /** Records a restart of a kept job's process. */
    restartedJob(id: string, startedAt: number) {
      db.run("UPDATE jobs SET restarts = restarts + 1, started_at = ?, state = 'running', exit_code = NULL, finished_at = NULL, stop_reason = NULL, notified = 0 WHERE id = ?", [startedAt, id]);
      changed("job", id);
    },

    /** Starts a stopped app again under the same row. */
    reopenApp(id: string, o: { startedAt: number; expiresAt: number }) {
      db.run("UPDATE jobs SET state = 'running', exit_code = NULL, finished_at = NULL, stop_reason = NULL, notified = 0, started_at = ?, expires_at = ? WHERE id = ? AND keep = 1", [
        o.startedAt,
        o.expiresAt,
        id,
      ]);
      changed("job", id);
    },

    setAppExpiry(id: string, expiresAt: number) {
      db.run("UPDATE jobs SET expires_at = ? WHERE id = ? AND keep = 1", [expiresAt, id]);
      changed("job", id);
    },

    deleteJob(id: string): boolean {
      const n = db.run("DELETE FROM jobs WHERE id = ?", [id]).changes;
      if (n) changed("job", id);
      return n === 1;
    },

    /** Running apps whose time is up. */
    expiredApps(): Job[] {
      return db.query<JobRow, [number]>("SELECT * FROM jobs WHERE keep = 1 AND state = 'running' AND expires_at <= ?").all(now()).map(toJob);
    },

    createAppSession(o: { jobId: string; token: string; host: string; expiresAt: number }) {
      db.run("INSERT INTO app_sessions (id, job_id, token_hash, host, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)", [newId("u"), o.jobId, hash(o.token), o.host, now(), o.expiresAt]);
    },

    appSession(token: string): AppSession | null {
      const r = db
        .query<{ id: string; job_id: string; host: string; expires_at: number }, [string, number]>("SELECT id, job_id, host, expires_at FROM app_sessions WHERE token_hash = ? AND expires_at > ?")
        .get(hash(token), now());
      return r ? { id: r.id, jobId: r.job_id, host: r.host, expiresAt: r.expires_at } : null;
    },

    /** Signs every browser out of an app. */
    deleteAppSessions(jobId: string) {
      db.run("DELETE FROM app_sessions WHERE job_id = ?", [jobId]);
    },

    sweepAppSessions() {
      db.run("DELETE FROM app_sessions WHERE expires_at <= ?", [now()]);
    },

    jobIds(): Set<string> {
      return new Set(
        db
          .query<{ id: string }, []>("SELECT id FROM jobs")
          .all()
          .map((r) => r.id),
      );
    },
  };
}
