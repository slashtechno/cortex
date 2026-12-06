// The ask and stage flows over the `actions` table: park on a pending action or stage one, settle it once, close what a task moved on from.
import type { Decision, ToolCall } from "@cortex/shared";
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
    store.changed("action", actionId);
    return actionId;
  });
}

/** Staged actions wait a day for Apply or Discard. */
export const STAGE_MS = 24 * 60 * 60_000;

/** Records a staged action and its verdict; the run goes on without the call. */
export function stage(store: Store, o: { run: Run; callId: string; tool: string; args: Record<string, unknown>; verdict: GateVerdict; now: number }): string {
  return store.tx(() => {
    const seq = store.task(o.run.taskId)!.seq + 1;
    const actionId = store.createAction({
      taskId: o.run.taskId,
      runId: o.run.id,
      callId: o.callId,
      tool: o.tool,
      args: o.args,
      seq,
      reason: o.verdict.reason,
      waits: "stage",
      expiresAt: o.now + STAGE_MS,
    });
    store.append(o.run.taskId, "tool.gated", { callId: o.callId, ...o.verdict, actionId }, o.run.id);
    store.changed("staged", actionId);
    store.changed("action", actionId);
    return actionId;
  });
}

const subject = (c: Pick<ToolCall, "tool" | "args">) => {
  const s = typeof c.args.command === "string" ? c.args.command : typeof c.args.path === "string" ? c.args.path : "";
  return s ? `${c.tool} (${s.length > 200 ? `${s.slice(0, 200)}...` : s})` : c.tool;
};

/** The result a call gets when it did not run: said plainly, so a model cannot read it as done. */
export const notRun = (c: Pick<ToolCall, "tool" | "args">, why: string) =>
  `NOT RUN: ${subject(c)} did not run, so nothing changed. Reason: ${why.replace(/\.$/, "")}. Do not say it ran or describe a result.`;

/** What the model reads for a staged call: it did not run, and the user may apply it later. */
export const staged = (c: Pick<ToolCall, "tool" | "args">, why: string) =>
  `STAGED: ${subject(c)} has not run, so nothing changed yet. It waits for the user to apply or discard it. Reason: ${why.replace(/\.$/, "")}. Carry on without it, and do not say it ran.`;

export const DENIED = "the user denied it. Do not retry it; ask what to do instead";
const EXPIRED = "the approval expired before anyone answered";

export type Settled = { ok: true; action: Action; requeue: Run | null } | { ok: false; action: Action | null };

/** Settles a pending action once: two taps on two devices, one wins. Re-queues the parked run when nothing else waits. */
export function settle(store: Store, actionId: string, decision: Decision): Settled {
  return store.tx(() => {
    const action = store.action(actionId);
    if (!action || !store.claimAction(actionId, decision)) return { ok: false, action };
    if (action.waits === "stage") {
      // A staged call already has its place in the log; Apply runs it with no run, and nothing is re-queued.
      store.append(action.taskId, "action.settled", { actionId, callId: action.callId, decision, staged: true });
      store.changed("staged", actionId);
      store.changed("action", actionId);
      return { ok: true, action: { ...action, state: decision }, requeue: null };
    }
    store.changed("action", actionId);
    store.append(action.taskId, "action.settled", { actionId, callId: action.callId, decision }, action.runId);
    if (decision !== "approved") store.append(action.taskId, "tool.finished", { callId: action.callId, ok: false, output: notRun(action, decision === "denied" ? DENIED : EXPIRED) }, action.runId);
    const run = action.runId ? store.run(action.runId) : null;
    const waiting = store.pendingActions(action.taskId).length > 0;
    return { ok: true, action: { ...action, state: decision }, requeue: run && !waiting && store.unparkRun(run.id) ? { ...run, status: "queued" } : null };
  });
}

/** Gives every open call of the latest step a result saying why it did not run, expiring its pending action. Call inside a transaction. */
export function closeOpen(store: Store, taskId: string, why: string, runId: string | null, note: Decision = "expired") {
  const pending = new Map(store.pendingActions(taskId).map((a) => [a.callId, a]));
  for (const c of openCalls(store.events(taskId))) {
    const a = pending.get(c.call.callId);
    if (a && store.claimAction(a.id, note)) {
      store.append(taskId, "action.settled", { actionId: a.id, callId: a.callId, decision: note }, runId);
      store.changed("action", a.id);
    }
    // A call cut off while running may have had effects, so only one that never started says nothing changed.
    const text = c.started ? `Cut off while running, so it may have run in part. Reason: ${why}. Check its effects before running it again.` : notRun(c.call, why);
    store.append(taskId, "tool.finished", { callId: c.call.callId, ok: false, output: text, ...(c.started ? { maybeRan: true } : {}) }, runId);
  }
}
