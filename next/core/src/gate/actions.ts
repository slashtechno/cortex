// The ask flow over the `actions` table: park on a pending action, settle it once, close what a task moved on from.
import type { Decision } from "@cortex/shared";
import type { Action, Run, Store } from "../store/index.ts";
import { openCalls } from "./calls.ts";
import type { GateVerdict } from "./check.ts";

/** Records the pending action and parks the run, in one transaction. */
export function ask(store: Store, o: { run: Run; callId: string; tool: string; args: Record<string, unknown>; verdict: GateVerdict }): string {
  return store.tx(() => {
    const seq = store.task(o.run.taskId)!.seq + 1;
    const actionId = store.createAction({ taskId: o.run.taskId, runId: o.run.id, callId: o.callId, tool: o.tool, args: o.args, seq, reason: o.verdict.reason });
    store.append(o.run.taskId, "tool.gated", { callId: o.callId, ...o.verdict, actionId }, o.run.id);
    store.parkRun(o.run.id);
    return actionId;
  });
}

export const DENIED = "The user denied this call. It did not run. Do not retry it; ask what to do instead.";

export type Settled = { ok: true; action: Action; requeue: Run | null } | { ok: false; action: Action | null };

/** Settles a pending action once: two taps on two devices, one wins. Re-queues the parked run when nothing else waits. */
export function settle(store: Store, actionId: string, decision: "approved" | "denied"): Settled {
  return store.tx(() => {
    const action = store.action(actionId);
    if (!action || !store.claimAction(actionId, decision)) return { ok: false, action };
    store.append(action.taskId, "action.settled", { actionId, callId: action.callId, decision }, action.runId);
    if (decision === "denied") store.append(action.taskId, "tool.finished", { callId: action.callId, ok: false, output: DENIED }, action.runId);
    const run = action.runId ? store.run(action.runId) : null;
    const waiting = store.pendingActions(action.taskId).length > 0;
    return { ok: true, action: { ...action, state: decision }, requeue: run && !waiting && store.unparkRun(run.id) ? { ...run, status: "queued" } : null };
  });
}

/** Gives every open call of the latest step a result, expiring its pending action, so the log can move on. Call inside a transaction. */
export function closeOpen(store: Store, taskId: string, output: string, runId: string | null, note: Decision = "expired") {
  const pending = new Map(store.pendingActions(taskId).map((a) => [a.callId, a]));
  for (const c of openCalls(store.events(taskId))) {
    const a = pending.get(c.call.callId);
    if (a && store.claimAction(a.id, note)) store.append(taskId, "action.settled", { actionId: a.id, callId: a.callId, decision: note }, runId);
    store.append(taskId, "tool.finished", { callId: c.call.callId, ok: false, output, ...(c.started ? { maybeRan: true } : {}) }, runId);
  }
}
