// Action rows: a gated call waiting on the user. A claim moves it out of `pending` exactly once.
import type { Database } from "bun:sqlite";
import type { Decision } from "@cortex/shared";
import { newId } from "./db.ts";

export type ActionState = "pending" | Decision;
export type Action = { id: string; taskId: string; runId: string | null; callId: string; tool: string; args: Record<string, unknown>; seq: number; state: ActionState; reason: string };

type ActionRow = { id: string; task_id: string; run_id: string | null; call_id: string; tool: string; args: string; seq: number; state: ActionState; verdict: string };
const toAction = (r: ActionRow): Action => ({ id: r.id, taskId: r.task_id, runId: r.run_id, callId: r.call_id, tool: r.tool, args: JSON.parse(r.args), seq: r.seq, state: r.state, reason: r.verdict });

export function createActionRows(db: Database, now: () => number) {
  return {
    createAction(o: { taskId: string; runId: string; callId: string; tool: string; args: Record<string, unknown>; seq: number; reason: string }): string {
      const id = newId("a");
      db.run("INSERT INTO actions (id, task_id, run_id, call_id, tool, args, seq, verdict, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", [
        id, o.taskId, o.runId, o.callId, o.tool, JSON.stringify(o.args), o.seq, o.reason, now(),
      ]);
      return id;
    },

    action(id: string): Action | null {
      const r = db.query<ActionRow, [string]>("SELECT * FROM actions WHERE id = ?").get(id);
      return r ? toAction(r) : null;
    },

    pendingActions(taskId: string): Action[] {
      return db.query<ActionRow, [string]>("SELECT * FROM actions WHERE task_id = ? AND state = 'pending' ORDER BY seq").all(taskId).map(toAction);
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
