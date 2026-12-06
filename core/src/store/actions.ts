// Action rows: a gated call waiting on the user. A claim moves it out of `pending` exactly once.
import type { Database } from "bun:sqlite";
import type { Decision } from "@cortex/shared";
import { newId } from "./db.ts";

export type ActionState = "pending" | Decision;
export type Action = {
  id: string;
  taskId: string;
  runId: string | null;
  callId: string;
  tool: string;
  args: Record<string, unknown>;
  seq: number;
  state: ActionState;
  reason: string;
  waits: "ask" | "stage";
  createdAt: number;
  expiresAt: number | null;
};

type ActionRow = {
  id: string;
  task_id: string;
  run_id: string | null;
  call_id: string;
  tool: string;
  args: string;
  seq: number;
  state: ActionState;
  verdict: string;
  waits: "ask" | "stage";
  created_at: number;
  expires_at: number | null;
};
const toAction = (r: ActionRow): Action => ({
  id: r.id,
  taskId: r.task_id,
  runId: r.run_id,
  callId: r.call_id,
  tool: r.tool,
  args: JSON.parse(r.args),
  seq: r.seq,
  state: r.state,
  reason: r.verdict,
  waits: r.waits,
  createdAt: r.created_at,
  expiresAt: r.expires_at,
});

export function createActionRows(db: Database, now: () => number) {
  return {
    /** A staged action expires after `expiresAt`; an asked one waits until a decision or until the task moves on. */
    createAction(o: { taskId: string; runId: string; callId: string; tool: string; args: Record<string, unknown>; seq: number; reason: string; waits?: "ask" | "stage"; expiresAt?: number }): string {
      const id = newId("a");
      db.run("INSERT INTO actions (id, task_id, run_id, call_id, tool, args, seq, verdict, waits, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [
        id,
        o.taskId,
        o.runId,
        o.callId,
        o.tool,
        JSON.stringify(o.args),
        o.seq,
        o.reason,
        o.waits ?? "ask",
        now(),
        o.expiresAt ?? null,
      ]);
      return id;
    },

    action(id: string): Action | null {
      const r = db.query<ActionRow, [string]>("SELECT * FROM actions WHERE id = ?").get(id);
      return r ? toAction(r) : null;
    },

    /** Asked actions a parked run waits on; staged ones never hold a run. */
    pendingActions(taskId: string): Action[] {
      return db.query<ActionRow, [string]>("SELECT * FROM actions WHERE task_id = ? AND state = 'pending' AND waits = 'ask' ORDER BY seq").all(taskId).map(toAction);
    },

    /** Staged actions still waiting for Apply or Discard, oldest first. */
    stagedActions(taskId?: string): Action[] {
      return (
        taskId
          ? db.query<ActionRow, [string]>("SELECT * FROM actions WHERE task_id = ? AND state = 'pending' AND waits = 'stage' ORDER BY created_at").all(taskId)
          : db.query<ActionRow, []>("SELECT * FROM actions WHERE state = 'pending' AND waits = 'stage' ORDER BY created_at").all()
      ).map(toAction);
    },

    /** Every action waiting on the user, asked or staged, across tasks; oldest first. */
    allPending(): Action[] {
      return db.query<ActionRow, []>("SELECT * FROM actions WHERE state = 'pending' ORDER BY created_at").all().map(toAction);
    },

    /** Staged actions claimed for Apply whose result never landed: core stopped while applying. */
    unfinishedApplies(): Action[] {
      return db.query<ActionRow, []>("SELECT * FROM actions WHERE state = 'approved' AND waits = 'stage' AND applied_at IS NULL").all().map(toAction);
    },

    markApplied(id: string) {
      db.run("UPDATE actions SET applied_at = ? WHERE id = ?", [now(), id]);
    },

    /** Pending actions whose `expires_at` has passed. */
    dueActions(): Action[] {
      return db.query<ActionRow, [number]>("SELECT * FROM actions WHERE state = 'pending' AND expires_at <= ? ORDER BY created_at").all(now()).map(toAction);
    },

    /** Moves a pending action to `state`; false when someone else settled it first. */
    claimAction(id: string, state: Decision): boolean {
      return db.run("UPDATE actions SET state = ?, settled_at = ? WHERE id = ? AND state = 'pending'", [state, now(), id]).changes === 1;
    },
  };
}
