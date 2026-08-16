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
  mode: "basic" | "ask" | "dangerous";
  enabled: boolean;
  runOnce: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  createdAt: string;
}

interface JobRow {
  id: string;
  name: string;
  cron: string;
  goal: string;
  provider: string | null;
  model: string | null;
  mode: string;
  enabled: number;
  run_once: number;
  last_run_at: string | null;
  next_run_at: string | null;
  created_at: string;
}

function rowToJob(row: JobRow): Job {
  return {
    id: row.id,
    name: row.name,
    cron: row.cron,
    goal: row.goal,
    provider: row.provider,
    model: row.model,
    mode: row.mode as Job["mode"],
    enabled: row.enabled === 1,
    runOnce: row.run_once === 1,
    lastRunAt: row.last_run_at,
    nextRunAt: row.next_run_at,
    createdAt: row.created_at,
  };
}

function computeNextRunAt(cron: string, from = new Date()): string {
  return CronExpressionParser.parse(cron, { currentDate: from }).next().toDate().toISOString();
}

export function createJob(opts: {
  name: string;
  cron: string;
  goal: string;
  provider?: string;
  model?: string;
  mode?: "basic" | "ask" | "dangerous";
  runOnce?: boolean;
}): Job {
  const id = randomUUID();
  const now = new Date().toISOString();
  const nextRunAt = computeNextRunAt(opts.cron);
  db.query(
    `INSERT INTO jobs (id, name, cron, goal, provider, model, mode, enabled, run_once, last_run_at, next_run_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, NULL, ?, ?)`
  ).run(
    id,
    opts.name,
    opts.cron,
    opts.goal,
    opts.provider ?? null,
    opts.model ?? null,
    opts.mode ?? "basic",
    opts.runOnce ? 1 : 0,
    nextRunAt,
    now
  );
  return getJob(id)!;
}

export function getJob(id: string): Job | null {
  const row = db.query<JobRow, [string]>("SELECT * FROM jobs WHERE id = ?").get(id);
  return row ? rowToJob(row) : null;
}

export function listJobs(): Job[] {
  return db.query<JobRow, []>("SELECT * FROM jobs ORDER BY created_at").all().map(rowToJob);
}

export function listDueJobs(now = new Date()): Job[] {
  return db
    .query<JobRow, [string]>(
      "SELECT * FROM jobs WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?"
    )
    .all(now.toISOString())
    .map(rowToJob);
}

export function markRun(id: string, ranAt = new Date()): void {
  const job = getJob(id);
  if (!job) return;
  const nextRunAt = computeNextRunAt(job.cron, ranAt);
  db.query("UPDATE jobs SET last_run_at = ?, next_run_at = ? WHERE id = ?").run(
    ranAt.toISOString(),
    nextRunAt,
    id
  );
}

// Cron changes recompute next_run_at from now, same as createJob; every other field left
// undefined keeps its current value.
// runOnce is deliberately absent from `updates` — it's a creation-time-only choice. Letting
// an update silently flip a live recurring job into one that deletes itself on its next fire
// is a bigger surprise than the feature is worth; create a new one-shot job instead.
export function updateJob(
  id: string,
  updates: Partial<{
    name: string;
    cron: string;
    goal: string;
    provider: string | null;
    model: string | null;
    mode: "basic" | "ask" | "dangerous";
    enabled: boolean;
  }>
): Job {
  const job = getJob(id);
  if (!job) throw new Error(`Unknown job ${id}`);

  const merged = { ...job, ...updates };
  const nextRunAt = updates.cron ? computeNextRunAt(updates.cron) : job.nextRunAt;
  db.query(
    `UPDATE jobs SET name = ?, cron = ?, goal = ?, provider = ?, model = ?, mode = ?, enabled = ?, run_once = ?, next_run_at = ? WHERE id = ?`
  ).run(
    merged.name,
    merged.cron,
    merged.goal,
    merged.provider,
    merged.model,
    merged.mode,
    merged.enabled ? 1 : 0,
    merged.runOnce ? 1 : 0,
    nextRunAt,
    id
  );
  return getJob(id)!;
}

// Returns whether a job actually existed, so a caller (e.g. the agent-facing
// delete_scheduled_task tool) can tell a real delete from a silent no-op on a bad id.
export function deleteJob(id: string): boolean {
  return db.query("DELETE FROM jobs WHERE id = ?").run(id).changes > 0;
}
