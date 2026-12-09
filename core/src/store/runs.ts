// Run rows: queued, claimed by one process, parked on an approval, finished.
import type { Database } from "bun:sqlite";
import type { RunSummary, RunTrigger, Usage } from "@cortex/shared";
import { newId } from "./db.ts";

export type RunStatus = "queued" | "running" | "parked" | "done" | "error" | "aborted";
/** Triggers that count toward the limit of runs in a row without the user. */
const NOTICE_TRIGGERS = new Set<RunTrigger>(["job", "child", "task"]);

export type Run = { id: string; taskId: string; trigger: RunTrigger; attended: boolean; status: RunStatus; owner: string | null };

type RunRow = { id: string; task_id: string; trigger: RunTrigger; attended: number; status: RunStatus; owner: string | null };
const toRun = (r: RunRow): Run => ({ id: r.id, taskId: r.task_id, trigger: r.trigger, attended: !!r.attended, status: r.status, owner: r.owner });

type SummaryRow = {
  id: string;
  task_id: string;
  title: string;
  project_id: string;
  trigger: RunTrigger;
  status: string;
  created_at: number;
  finished_at: number | null;
  tokens_in: number;
  tokens_out: number;
};
const SUMMARY = "SELECT r.id, r.task_id, t.title, t.project_id, r.trigger, r.status, r.created_at, r.finished_at, r.tokens_in, r.tokens_out FROM runs r JOIN tasks t ON t.id = r.task_id";
const toSummary = (r: SummaryRow): RunSummary => ({
  id: r.id,
  taskId: r.task_id,
  taskTitle: r.title,
  projectId: r.project_id,
  trigger: r.trigger,
  status: r.status,
  createdAt: r.created_at,
  finishedAt: r.finished_at,
  tokensIn: r.tokens_in,
  tokensOut: r.tokens_out,
});

export function createRunRows(db: Database, now: () => number) {
  return {
    run(id: string): Run | null {
      const r = db.query<RunRow, [string]>("SELECT * FROM runs WHERE id = ?").get(id);
      return r ? toRun(r) : null;
    },

    liveRun(taskId: string): Run | null {
      const r = db.query<RunRow, [string]>("SELECT * FROM runs WHERE task_id = ? AND status IN ('queued','running','parked')").get(taskId);
      return r ? toRun(r) : null;
    },

    queueRun(taskId: string, trigger: RunTrigger, attended = true): Run {
      const id = newId("r");
      db.run("INSERT INTO runs (id, task_id, trigger, attended, created_at) VALUES (?, ?, ?, ?, ?)", [id, taskId, trigger, attended ? 1 : 0, now()]);
      return { id, taskId, trigger, attended, status: "queued", owner: null };
    },

    setRunAttended(runId: string) {
      db.run("UPDATE runs SET attended = 1 WHERE id = ?", [runId]);
    },

    /** Claims a queued run for this process; false when another claimed it first. */
    claimRun(runId: string, owner: string): boolean {
      return db.run("UPDATE runs SET status = 'running', owner = ? WHERE id = ? AND status = 'queued'", [owner, runId]).changes > 0;
    },

    /** Takes over a run from the owner the caller saw; of two resumers racing for one orphan, exactly one wins. */
    takeOver(runId: string, from: string | null, to: string): boolean {
      return db.run("UPDATE runs SET status = 'running', owner = ? WHERE id = ? AND status IN ('queued','running') AND owner IS ?", [to, runId, from]).changes > 0;
    },

    /** Runs a process left queued or running; with the database lock held, their owners are gone. */
    orphans(owner: string): Run[] {
      return db.query<RunRow, [string]>("SELECT * FROM runs WHERE status IN ('queued','running') AND owner IS NOT ? ORDER BY created_at").all(owner).map(toRun);
    },

    /** Parks a running run on an approval; nothing about it is held in memory. */
    parkRun(runId: string) {
      db.run("UPDATE runs SET status = 'parked', owner = NULL WHERE id = ? AND status = 'running'", [runId]);
    },

    /** Re-queues a parked run; false when it was not parked. */
    unparkRun(runId: string): boolean {
      return db.run("UPDATE runs SET status = 'queued' WHERE id = ? AND status = 'parked'", [runId]).changes > 0;
    },

    /** Token counts add up across the run's parked and resumed stretches. */
    addRunUsage(runId: string, u: Usage) {
      db.run("UPDATE runs SET tokens_in = tokens_in + ?, tokens_out = tokens_out + ? WHERE id = ?", [u.input + u.cached, u.output, runId]);
    },

    finishRun(runId: string, status: "done" | "error" | "aborted") {
      db.run("UPDATE runs SET status = ?, finished_at = ? WHERE id = ?", [status, now(), runId]);
    },

    /** Runs that are queued, running or parked, across tasks. */
    liveRuns(): RunSummary[] {
      return db.query<SummaryRow, []>(`${SUMMARY} WHERE r.status IN ('queued','running','parked') ORDER BY r.created_at`).all().map(toSummary);
    },

    recentRuns(limit: number): RunSummary[] {
      return db.query<SummaryRow, [number]>(`${SUMMARY} ORDER BY r.created_at DESC LIMIT ?`).all(limit).map(toSummary);
    },

    /** Tasks whose latest run failed since `after`, with the error the log recorded. */
    failedRuns(after: number): { runId: string; taskId: string; taskTitle: string; at: number }[] {
      return db
        .query<{ id: string; task_id: string; title: string; finished_at: number }, [number]>(
          `SELECT r.id, r.task_id, t.title, r.finished_at FROM runs r JOIN tasks t ON t.id = r.task_id
           WHERE r.status = 'error' AND r.finished_at >= ? AND r.id = (SELECT id FROM runs WHERE task_id = r.task_id ORDER BY created_at DESC LIMIT 1)
           ORDER BY r.finished_at DESC`,
        )
        .all(after)
        .map((r) => ({ runId: r.id, taskId: r.task_id, taskTitle: r.title, at: r.finished_at }));
    },

    /** How many of the task's latest runs in a row a job, a child or another task started, back to the last other trigger, counting at most `atMost`. */
    noticeRunsInARow(taskId: string, atMost: number): number {
      // SQLite reads a negative LIMIT as none.
      const triggers = db
        .query<{ trigger: RunTrigger }, [string, number]>("SELECT trigger FROM runs WHERE task_id = ? ORDER BY created_at DESC, id DESC LIMIT ?")
        .all(taskId, Number.isFinite(atMost) ? atMost : -1);
      const i = triggers.findIndex((r) => !NOTICE_TRIGGERS.has(r.trigger));
      return i < 0 ? triggers.length : i;
    },
  };
}
