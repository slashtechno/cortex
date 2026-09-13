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
  // True when nextRunAt was pulled in early by rescheduleSooner after a retryable failure,
  // rather than being the cron's own next occurrence — see tick.ts's retryLaterIfTransientFailure.
  retryPending: boolean;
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
  };
}

function computeNextRunAt(cron: string, from = new Date()): string {
  return CronExpressionParser.parse(cron, { currentDate: from }).next().toDate().toISOString();
}

interface NewJobOpts {
  name: string;
  cron: string;
  goal: string;
  provider?: string;
  model?: string;
  reasoningEffort?: string;
  runOnce?: boolean;
}

function insertJob(opts: NewJobOpts, status: Job["status"]): Job {
  const id = randomUUID();
  const now = new Date().toISOString();
  const nextRunAt = computeNextRunAt(opts.cron);
  try {
    db.query(
      `INSERT INTO jobs (id, name, cron, goal, provider, model, reasoning_effort, status, run_once, last_run_at, next_run_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
    ).run(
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
      now
    );
  } catch (err) {
    if (err instanceof Error && err.message.includes("UNIQUE constraint failed: jobs.name")) {
      throw new Error(`A job named "${opts.name}" already exists — edit or propose an update to it instead of creating a new one.`);
    }
    throw err;
  }
  return getJob(id)!;
}

// The only two ways a job comes into existence — no `status` parameter to get wrong. A human
// filling in the Schedule page's own form IS the approval (createApprovedJob, zero added
// friction); an agent's proposal (propose_scheduled_task) always lands inert until a human
// approves it, mirroring skills' propose/approve split.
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

// Newest first — same as listSkills' proposed_at DESC — so a fresh proposal is the first thing
// the Schedule page shows instead of buried below every existing job, which would undercut the
// whole point of a review gate the human might not otherwise notice.
// created_at has millisecond resolution -- two inserts landing in the same millisecond would tie
// under created_at alone, leaving SQLite's tie-break unspecified. rowid is monotonic per insert
// (jobs isn't a WITHOUT ROWID table), so it's a reliable secondary sort with no timing dependence.
export function listJobs(): Job[] {
  return db.query<JobRow, []>("SELECT * FROM jobs ORDER BY created_at DESC, rowid DESC").all().map(rowToJob);
}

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
  const nextRunAt = computeNextRunAt(job.cron, ranAt);
  // Whatever pending retry there was has now been attempted (this run IS that attempt, or a
  // normal cron fire superseded it) — either way next_run_at below is the cron's own value again.
  db.query("UPDATE jobs SET last_run_at = ?, next_run_at = ?, retry_pending = 0 WHERE id = ?").run(
    ranAt.toISOString(),
    nextRunAt,
    id
  );
}

// Pulls a recurring job's next fire in, never pushes it out — only called after a run ends in
// a retryable ERROR (see tick.ts), so a job whose cron is already more frequent than `delayMs`
// (e.g. every 15 min) just keeps its existing sooner next_run_at instead of being slowed down.
// Sets retry_pending so the Schedule page can explain why next_run_at looks earlier than the
// cron would predict, instead of showing a number that just looks wrong.
export function rescheduleSooner(id: string, delayMs: number, from = new Date()): void {
  const job = getJob(id);
  if (!job || !job.nextRunAt) return;
  const candidate = new Date(from.getTime() + delayMs).toISOString();
  if (candidate < job.nextRunAt) {
    db.query("UPDATE jobs SET next_run_at = ?, retry_pending = 1 WHERE id = ?").run(candidate, id);
  }
}

// Cron changes recompute next_run_at from now, same as createApprovedJob; every other field
// left undefined keeps its current value. Status transitions go through the dedicated
// approve/reject/deactivate/reactivate functions below, not through here.
// runOnce is deliberately absent — it's a creation-time-only choice. Letting an update silently
// flip a live recurring job into one that deletes itself on its next fire is a bigger surprise
// than the feature is worth; create a new one-shot job instead.
export function updateJob(
  id: string,
  updates: Partial<{
    name: string;
    cron: string;
    goal: string;
    provider: string | null;
    model: string | null;
    reasoningEffort: string | null;
  }>
): Job {
  const job = getJob(id);
  if (!job) throw new Error(`Unknown job ${id}`);

  const merged = { ...job, ...updates };
  const nextRunAt = updates.cron ? computeNextRunAt(updates.cron) : job.nextRunAt;
  const retryPending = updates.cron ? 0 : job.retryPending ? 1 : 0;
  db.query(
    `UPDATE jobs SET name = ?, cron = ?, goal = ?, provider = ?, model = ?, reasoning_effort = ?, next_run_at = ?, retry_pending = ? WHERE id = ?`
  ).run(
    merged.name,
    merged.cron,
    merged.goal,
    merged.provider,
    merged.model,
    merged.reasoningEffort,
    nextRunAt,
    retryPending,
    id
  );
  return getJob(id)!;
}

// Agent-facing counterpart to updateJob, mirroring skills' propose-in-place (propose.ts's
// proposeSkill re-proposing an existing name): drops the job straight back to 'proposed', taking
// it out of listDueJobs immediately, not just once approved — an approved job's schedule pauses
// the moment an update is proposed for it. Same fields propose_scheduled_task can set (not
// provider/model — those stay whatever the job already has). Same "no history kept"
// tradeoff as skills too: rejecting this via rejectProposedJob deletes the row outright, old
// values included, not just the pending edit.
export function proposeJobUpdate(
  id: string,
  updates: Partial<{ name: string; cron: string; goal: string; runOnce: boolean }>
): Job {
  const job = getJob(id);
  if (!job) throw new Error(`Unknown job ${id}`);

  const merged = { ...job, ...updates };
  const nextRunAt = updates.cron ? computeNextRunAt(updates.cron) : job.nextRunAt;
  const retryPending = updates.cron ? 0 : job.retryPending ? 1 : 0;
  try {
    db.query(
      `UPDATE jobs SET name = ?, cron = ?, goal = ?, run_once = ?, status = 'proposed', next_run_at = ?, retry_pending = ? WHERE id = ?`
    ).run(merged.name, merged.cron, merged.goal, merged.runOnce ? 1 : 0, nextRunAt, retryPending, id);
  } catch (err) {
    if (err instanceof Error && err.message.includes("UNIQUE constraint failed: jobs.name")) {
      throw new Error(`A job named "${merged.name}" already exists.`);
    }
    throw err;
  }
  return getJob(id)!;
}

// A proposed job a human reviews and accepts. Recomputes next_run_at from NOW rather than
// keeping whatever was computed at propose time — a job can sit pending for a while, and the
// cron's next match at propose time may already be in the past by the time it's approved.
export function approveJob(id: string): Job {
  const job = getJob(id);
  if (!job || job.status !== "proposed") throw new Error(`Job "${id}" is not a pending proposal`);
  db.query("UPDATE jobs SET status='approved', next_run_at=?, retry_pending=0 WHERE id=?").run(computeNextRunAt(job.cron), id);
  return getJob(id)!;
}

// Rejects/deletes a pending proposal. No history is kept — this is a single-user personal app,
// not a team tool where "who rejected what and why" needs an audit trail (same reasoning as
// skills' deletePendingSkill).
export function rejectProposedJob(id: string): void {
  const job = getJob(id);
  if (!job || job.status !== "proposed") throw new Error(`Job "${id}" is not a pending proposal`);
  deleteJob(id);
}

// Stops it firing without losing it — reversible via reactivateJob, unlike reject/delete.
export function deactivateJob(id: string): Job {
  const job = getJob(id);
  if (!job || job.status !== "approved") throw new Error(`Job "${id}" is not approved`);
  db.query("UPDATE jobs SET status='deactivated' WHERE id=?").run(id);
  return getJob(id)!;
}

// Recomputes next_run_at from now, same reasoning as approveJob — a job can sit deactivated for
// a while.
export function reactivateJob(id: string): Job {
  const job = getJob(id);
  if (!job || job.status !== "deactivated") throw new Error(`Job "${id}" is not deactivated`);
  db.query("UPDATE jobs SET status='approved', next_run_at=?, retry_pending=0 WHERE id=?").run(computeNextRunAt(job.cron), id);
  return getJob(id)!;
}

// Permanent delete, only for jobs already taken off the live path — deactivate first is the
// confirmation step, same as reject/delete is proposed-only for skills.
export function deleteDeactivatedJob(id: string): void {
  const job = getJob(id);
  if (!job || job.status !== "deactivated") throw new Error(`Job "${id}" is not deactivated`);
  deleteJob(id);
}

// Unguarded low-level delete — used by the two functions above (which already checked status)
// and by tick.ts's run_once self-delete, which fires before the run even starts and has no
// occasion to go through a status check. Not meant to be called directly from a route.
export function deleteJob(id: string): boolean {
  return db.query("DELETE FROM jobs WHERE id = ?").run(id).changes > 0;
}
