// Run rows: queued, running, parked on an approval, finished.
import type { Database } from "bun:sqlite";
import type { RunTrigger } from "@cortex/shared";
import { newId } from "./db.ts";

export type RunStatus = "queued" | "running" | "parked" | "done" | "error" | "aborted";

export type Run = { id: string; taskId: string; trigger: RunTrigger; attended: boolean; status: RunStatus };

type RunRow = { id: string; task_id: string; trigger: RunTrigger; attended: number; status: RunStatus };
const toRun = (r: RunRow): Run => ({ id: r.id, taskId: r.task_id, trigger: r.trigger, attended: !!r.attended, status: r.status });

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
      return { id, taskId, trigger, attended, status: "queued" };
    },

    setRunAttended(runId: string) {
      db.run("UPDATE runs SET attended = 1 WHERE id = ?", [runId]);
    },

    /** Starts a queued run; false when it is no longer queued. */
    claimRun(runId: string): boolean {
      return db.run("UPDATE runs SET status = 'running' WHERE id = ? AND status = 'queued'", [runId]).changes > 0;
    },

    /** Runs queued or running. At start an earlier process left every one of them, since the database opens for one process at a time. */
    unfinishedRuns(): Run[] {
      return db.query<RunRow, []>("SELECT * FROM runs WHERE status IN ('queued','running') ORDER BY created_at").all().map(toRun);
    },

    /** Parks a running run on an approval; nothing about it is held in memory. */
    parkRun(runId: string) {
      db.run("UPDATE runs SET status = 'parked' WHERE id = ? AND status = 'running'", [runId]);
    },

    /** Re-queues a parked run; false when it was not parked. */
    unparkRun(runId: string): boolean {
      return db.run("UPDATE runs SET status = 'queued' WHERE id = ? AND status = 'parked'", [runId]).changes > 0;
    },

    finishRun(runId: string, status: "done" | "error" | "aborted") {
      db.run("UPDATE runs SET status = ?, finished_at = ? WHERE id = ?", [status, now(), runId]);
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
  };
}
