// Run rows: queued, claimed by one process, parked on an approval, finished.
import type { Database } from "bun:sqlite";
import type { RunTrigger } from "@cortex/shared";
import { newId } from "./db.ts";

export type RunStatus = "queued" | "running" | "parked" | "done" | "error" | "aborted";
export type Run = { id: string; taskId: string; trigger: RunTrigger; attended: boolean; status: RunStatus; owner: string | null };

type RunRow = { id: string; task_id: string; trigger: RunTrigger; attended: number; status: RunStatus; owner: string | null };
const toRun = (r: RunRow): Run => ({ id: r.id, taskId: r.task_id, trigger: r.trigger, attended: !!r.attended, status: r.status, owner: r.owner });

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

    /** Claims a queued run for this process; false when another claimed it first. */
    claimRun(runId: string, owner: string): boolean {
      return db.run("UPDATE runs SET status = 'running', owner = ? WHERE id = ? AND status = 'queued'", [owner, runId]).changes === 1;
    },

    /** Takes over a run from the owner the caller saw; of two resumers racing for one orphan, exactly one wins. */
    takeOver(runId: string, from: string | null, to: string): boolean {
      return db.run("UPDATE runs SET status = 'running', owner = ? WHERE id = ? AND status IN ('queued','running') AND owner IS ?", [to, runId, from]).changes === 1;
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
      return db.run("UPDATE runs SET status = 'queued' WHERE id = ? AND status = 'parked'", [runId]).changes === 1;
    },

    finishRun(runId: string, status: "done" | "error" | "aborted") {
      db.run("UPDATE runs SET status = ?, finished_at = ? WHERE id = ?", [status, now(), runId]);
    },
  };
}
