import { randomUUID } from "node:crypto";
import { CronExpressionParser } from "cron-parser";
import { db } from "../db/client.ts";

export interface Job {
  id: string;
  name: string;
  cron: string;
  goal: string;
  provider: string | null;
  model: string | null;
  reasoningEffort: string | null;
  status: "proposed" | "approved" | "deactivated";
  runOnce: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  createdAt: string;
  // True when nextRunAt was pulled in early by rescheduleSooner after a retryable failure.
  retryPending: boolean;
  // Runs in a row that ended in ERROR; at MAX_CONSECUTIVE_FAILURES the job is deactivated.
  consecutiveFailures: number;
  // Tool names a run of this job may use; null means every tool.
  allowedTools: string[] | null;
  // A heartbeat is a job aimed at an existing session on a fixed interval instead of a cron (db/heartbeat.ts).
  targetSessionId: string | null;
  everyMinutes: number | null;
  // Approval mode the job's runs keep, and the project whose folder they work in.
  mode: "strict" | "auto";
  projectId: string | null;
}

interface JobRow {
  id: string;
  name: string;
  cron: string;
  goal: string;
  provider: string | null;
  model: string | null;
  reasoning_effort: string | null;
  status: string;
  run_once: number;
  last_run_at: string | null;
  next_run_at: string | null;
  created_at: string;
  retry_pending: number;
  consecutive_failures: number;
  allowed_tools: string | null;
  target_session_id: string | null;
  every_minutes: number | null;
  mode: string;
  project_id: string | null;
}

function rowToJob(row: JobRow): Job {
  return {
    id: row.id,
    name: row.name,
    cron: row.cron,
    goal: row.goal,
    provider: row.provider,
    model: row.model,
    reasoningEffort: row.reasoning_effort,
    status: row.status as Job["status"],
    runOnce: row.run_once === 1,
    lastRunAt: row.last_run_at,
    nextRunAt: row.next_run_at,
    createdAt: row.created_at,
    retryPending: row.retry_pending === 1,
    consecutiveFailures: row.consecutive_failures,
    allowedTools: row.allowed_tools === null ? null : (JSON.parse(row.allowed_tools) as string[]),
    targetSessionId: row.target_session_id,
    everyMinutes: row.every_minutes,
    mode: row.mode === "auto" ? "auto" : "strict",
    projectId: row.project_id,
  };
}

function computeNextRunAt(cron: string, from = new Date()): string {
  return CronExpressionParser.parse(cron, { currentDate: from }).next().toDate().toISOString();
}

// The next fire after `from`: the fixed interval for a heartbeat, otherwise the cron's next slot.
function nextFire(schedule: { cron: string; everyMinutes: number | null }, from = new Date()): string {
  if (schedule.everyMinutes) return new Date(from.getTime() + schedule.everyMinutes * 60_000).toISOString();
  return computeNextRunAt(schedule.cron, from);
}

const UNIQUE_NAME = "UNIQUE constraint failed: jobs.name";

// Runs a write and turns the duplicate-name constraint failure into `message`.
function withUniqueName<T>(message: string, write: () => T): T {
  try {
    return write();
  } catch (err) {
    if (err instanceof Error && err.message.includes(UNIQUE_NAME)) throw new Error(message);
    throw err;
  }
}

function requireJob(id: string): Job {
  const job = getJob(id);
  if (!job) throw new Error(`Unknown job ${id}`);
  return job;
}

function requireJobStatus(id: string, status: Job["status"], description: string): Job {
  const job = getJob(id);
  if (!job || job.status !== status) throw new Error(`Job "${id}" is not ${description}`);
  return job;
}

// A cron change recomputes next_run_at from now and drops any pending retry.
function scheduleFields(job: Job, cron: string | undefined) {
  return {
    nextRunAt: cron ? computeNextRunAt(cron) : job.nextRunAt,
    retryPending: !cron && job.retryPending ? 1 : 0,
  };
}

// Recomputed from now, since a job can sit proposed or deactivated while its cron slot passes.
function activate(job: Job): Job {
  db.query("UPDATE jobs SET status='approved', next_run_at=?, retry_pending=0, consecutive_failures=0 WHERE id=?").run(
    nextFire(job),
    job.id
  );
  return getJob(job.id)!;
}

interface NewJobOpts {
  name: string;
  cron: string;
  goal: string;
  provider?: string;
  model?: string;
  reasoningEffort?: string;
  runOnce?: boolean;
  allowedTools?: string[];
  mode?: "strict" | "auto";
  projectId?: string | null;
}

function insertJob(opts: NewJobOpts, status: Job["status"]): Job {
  const id = randomUUID();
  const now = new Date().toISOString();
  const nextRunAt = computeNextRunAt(opts.cron);
  withUniqueName(
    `A job named "${opts.name}" already exists — edit or propose an update to it instead of creating a new one.`,
    () =>
      db
        .query(
          `INSERT INTO jobs (id, name, cron, goal, provider, model, reasoning_effort, status, run_once, last_run_at, next_run_at, created_at, allowed_tools, mode, project_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          opts.name,
          opts.cron,
          opts.goal,
          opts.provider ?? null,
          opts.model ?? null,
          opts.reasoningEffort ?? null,
          status,
          opts.runOnce ? 1 : 0,
          nextRunAt,
          now,
          opts.allowedTools ? JSON.stringify(opts.allowedTools) : null,
          opts.mode ?? "strict",
          opts.projectId ?? null
        )
  );
  return getJob(id)!;
}

// The only two ways a job is created. A human filling in the Schedule form is the approval
// (createApprovedJob); an agent's proposal lands inert until a human approves it.
export function proposeJob(opts: NewJobOpts): Job {
  return insertJob(opts, "proposed");
}

export function createApprovedJob(opts: NewJobOpts): Job {
  return insertJob(opts, "approved");
}

export function getJob(id: string): Job | null {
  const row = db.query<JobRow, [string]>("SELECT * FROM jobs WHERE id = ?").get(id);
  return row ? rowToJob(row) : null;
}

// The Schedule page's jobs, newest first so a fresh proposal is on top; heartbeats are not listed.
// rowid breaks created_at ties (millisecond resolution) deterministically.
export function listJobs(): Job[] {
  return db
    .query<JobRow, []>("SELECT * FROM jobs WHERE target_session_id IS NULL ORDER BY created_at DESC, rowid DESC")
    .all()
    .map(rowToJob);
}

// Every due row, heartbeats included: tick.ts fires both through the same path.
export function listDueJobs(now = new Date()): Job[] {
  return db
    .query<JobRow, [string]>(
      "SELECT * FROM jobs WHERE status = 'approved' AND next_run_at IS NOT NULL AND next_run_at <= ?"
    )
    .all(now.toISOString())
    .map(rowToJob);
}

export function markRun(id: string, ranAt = new Date()): void {
  const job = getJob(id);
  if (!job) return;
  const nextRunAt = nextFire(job, ranAt);
  // Any pending retry is now spent, so next_run_at is the cron's own value again.
  db.query("UPDATE jobs SET last_run_at = ?, next_run_at = ?, retry_pending = 0 WHERE id = ?").run(
    ranAt.toISOString(),
    nextRunAt,
    id
  );
}

export function resetJobFailures(id: string): void {
  db.query("UPDATE jobs SET consecutive_failures = 0 WHERE id = ?").run(id);
}

// Returns the new count.
export function recordJobFailure(id: string): number {
  db.query("UPDATE jobs SET consecutive_failures = consecutive_failures + 1 WHERE id = ?").run(id);
  return getJob(id)?.consecutiveFailures ?? 0;
}

// Pulls a job's next fire in, never out: a cron more frequent than `delayMs` keeps its sooner
// time. Sets retry_pending so the Schedule page can explain the early next_run_at.
export function rescheduleSooner(id: string, delayMs: number, from = new Date()): void {
  const job = getJob(id);
  if (!job || !job.nextRunAt) return;
  const candidate = new Date(from.getTime() + delayMs).toISOString();
  if (candidate < job.nextRunAt) {
    db.query("UPDATE jobs SET next_run_at = ?, retry_pending = 1 WHERE id = ?").run(candidate, id);
  }
}

// Undefined fields keep their value; status changes go through the functions below. runOnce is
// absent on purpose: flipping a live job into one that deletes itself on its next fire is too surprising.
export function updateJob(
  id: string,
  updates: Partial<{
    name: string;
    cron: string;
    goal: string;
    provider: string | null;
    model: string | null;
    reasoningEffort: string | null;
    allowedTools: string[] | null;
    mode: "strict" | "auto";
    projectId: string | null;
  }>
): Job {
  const job = requireJob(id);
  const merged = { ...job, ...updates };
  const { nextRunAt, retryPending } = scheduleFields(job, updates.cron);
  db.query(
    `UPDATE jobs SET name = ?, cron = ?, goal = ?, provider = ?, model = ?, reasoning_effort = ?, next_run_at = ?, retry_pending = ?, allowed_tools = ?, mode = ?, project_id = ? WHERE id = ?`
  ).run(
    merged.name,
    merged.cron,
    merged.goal,
    merged.provider,
    merged.model,
    merged.reasoningEffort,
    nextRunAt,
    retryPending,
    merged.allowedTools ? JSON.stringify(merged.allowedTools) : null,
    merged.mode,
    merged.projectId,
    id
  );
  return getJob(id)!;
}

// Agent-facing counterpart of updateJob: drops the job back to 'proposed', which pauses its
// schedule at once. Provider and model are not editable here. Rejecting the proposal deletes the
// row, old values included.
export function proposeJobUpdate(
  id: string,
  updates: Partial<{ name: string; cron: string; goal: string; runOnce: boolean; allowedTools: string[] | null }>
): Job {
  const job = requireJob(id);
  const merged = { ...job, ...updates };
  const { nextRunAt, retryPending } = scheduleFields(job, updates.cron);
  withUniqueName(`A job named "${merged.name}" already exists.`, () =>
    db
      .query(
        `UPDATE jobs SET name = ?, cron = ?, goal = ?, run_once = ?, status = 'proposed', next_run_at = ?, retry_pending = ?, allowed_tools = ? WHERE id = ?`
      )
      .run(
        merged.name,
        merged.cron,
        merged.goal,
        merged.runOnce ? 1 : 0,
        nextRunAt,
        retryPending,
        merged.allowedTools ? JSON.stringify(merged.allowedTools) : null,
        id
      )
  );
  return getJob(id)!;
}

export function approveJob(id: string): Job {
  return activate(requireJobStatus(id, "proposed", "a pending proposal"));
}

// Deletes a pending proposal; no history is kept.
export function rejectProposedJob(id: string): void {
  requireJobStatus(id, "proposed", "a pending proposal");
  deleteJob(id);
}

// Stops a job firing without losing it; reversible via reactivateJob.
export function deactivateJob(id: string): Job {
  requireJobStatus(id, "approved", "approved");
  db.query("UPDATE jobs SET status='deactivated' WHERE id=?").run(id);
  return getJob(id)!;
}

export function reactivateJob(id: string): Job {
  return activate(requireJobStatus(id, "deactivated", "deactivated"));
}

// Permanent delete, only for deactivated jobs: deactivating first is the confirmation step.
export function deleteDeactivatedJob(id: string): void {
  requireJobStatus(id, "deactivated", "deactivated");
  deleteJob(id);
}

// Unchecked delete, for the functions above and tick.ts's run-once self-delete. Not for routes.
// The job's folder (chats/job-<id>) stays in the workspace; files are deleted from the Files panel.
export function deleteJob(id: string): boolean {
  return db.query("DELETE FROM jobs WHERE id = ?").run(id).changes > 0;
}
