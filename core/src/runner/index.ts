// Claims queued runs and drives them through the loop; owns stop, resume, approvals, edit-and-retry, compaction and delete-while-running.
import type { CompactResult, GrantLength } from "@cortex/shared";
import { newId, type Action, type Run } from "../store/index.ts";
import { closeOpen, settle, type Settled } from "../gate/index.ts";
import { compact, runLoop, runTool, MAYBE_RAN, type LoopDeps } from "../loop/index.ts";
import { titleOf } from "../tasks/index.ts";

export type Runner = ReturnType<typeof createRunner>;

export class Busy extends Error {}
export class NotFound extends Error {}

const NO_USAGE = { input: 0, cached: 0, output: 0 };

// How long a halt waits for running loops to settle before going on without them.
const HALT_WAIT_MS = 10_000;

/** `afterRun` hears each loop that ends here, finished or parked; child tasks report to their parents through it. */
/** `approved` hears a call the user approved before it runs, in the same transaction. */
export function createRunner(o: LoopDeps & { bootId: string; afterRun?: (taskId: string) => void; approved?: (a: Action, length: GrantLength) => void }) {
  const { store, bootId, afterRun, approved, ...rest } = o;
  const live = new Map<string, { ctl: AbortController; done: Promise<void> }>();
  const compacting = new Set<string>();
  let applying: Promise<void> = Promise.resolve();
  const deps: LoopDeps = { store, ...rest };

  const drive = (run: Run) => {
    const ctl = new AbortController();
    // The loop counts as live until afterRun is done with the store, so a waiter on `busy` sees the whole run.
    const done = runLoop(deps, run, ctl.signal).finally(() => {
      try {
        if (store.task(run.taskId)) afterRun?.(run.taskId);
      } finally {
        if (live.get(run.taskId)?.ctl === ctl) live.delete(run.taskId);
      }
    });
    live.set(run.taskId, { ctl, done });
  };

  /** Aborts the task's loop, if one runs here, and waits for it to write its last event. */
  async function halt(taskId: string) {
    const l = live.get(taskId);
    if (!l) return;
    l.ctl.abort();
    await l.done;
  }

  async function apply(a: Action) {
    const record = (ok: boolean, output: string, filesChanged?: string[]) =>
      store.tx(() => {
        if (store.task(a.taskId)) store.append(a.taskId, "action.applied", { actionId: a.id, callId: a.callId, ok, output, ...(filesChanged?.length ? { filesChanged } : {}) });
        store.markApplied(a.id);
      });
    const task = store.task(a.taskId);
    if (!task) return;
    const spec = deps.toolsFor(task).get(a.tool);
    const parsed = spec?.schema.safeParse(a.args);
    if (!spec || !parsed?.success) return void record(false, spec ? "The stored arguments are no longer valid for this tool." : `There is no tool named ${a.tool} now.`);
    try {
      const out = await runTool(deps, task, spec, parsed.data, {
        callId: a.callId,
        executionId: newId("x"),
        runId: a.runId ?? a.id,
        signal: new AbortController().signal,
        window: await deps.contextWindow(task),
      });
      record(out.ok, out.output, out.filesChanged);
    } catch (e) {
      record(false, e instanceof Error ? e.message : String(e));
    }
  }

  const runner = {
    /** True when no loop or compaction runs here. */
    quiet: () => live.size === 0 && compacting.size === 0,

    /** Whether a loop for this task still runs here. */
    busy: (taskId: string) => live.has(taskId),

    start(run: Run) {
      if (store.claimRun(run.id, bootId)) drive(run);
    },

    /** Aborts the loops of these tasks and waits (bounded) for them to write their last events. */
    async halt(taskIds: string[]) {
      const loops = taskIds.flatMap((id) => {
        const l = live.get(id);
        l?.ctl.abort();
        return l ? [l.done] : [];
      });
      await Promise.race([Promise.all(loops), Bun.sleep(HALT_WAIT_MS)]);
    },

    /** Aborts a running loop, its children's first; a parked or queued run is ended here, its open calls closed. */
    stop(taskId: string) {
      for (const c of store.children(taskId)) runner.stop(c.id);
      const l = live.get(taskId);
      if (l) return void l.ctl.abort();
      const ended = store.tx(() => {
        const run = store.liveRun(taskId);
        if (!run || run.status === "running") return false;
        closeOpen(store, taskId, "the task was stopped", run.id);
        store.append(taskId, "run.finished", { runId: run.id, status: "aborted", usage: NO_USAGE }, run.id);
        store.finishRun(run.id, "aborted");
        return true;
      });
      // Like a loop's end, so a stopped child's parent hears at once.
      if (ended) afterRun?.(taskId);
    },

    /** Takes over runs an earlier process left queued or running, and closes applies it cut off. */
    resume() {
      for (const a of store.unfinishedApplies())
        store.tx(() => {
          if (store.task(a.taskId)) store.append(a.taskId, "action.applied", { actionId: a.id, callId: a.callId, ok: false, maybeRan: true, output: MAYBE_RAN });
          store.markApplied(a.id);
        });
      for (const run of store.orphans(bootId)) if (store.takeOver(run.id, run.owner, bootId)) drive({ ...run, status: "running", owner: bootId });
    },

    /**
     * Approves or denies a call waiting for the user. An asked call runs inside its re-queued run, before the next model step;
     * a staged call has no run, so approving it runs the stored call with no model turn, and `done` resolves when its result is in the log.
     * Both go through one claim, so two taps settle it once.
     */
    decide(actionId: string, decision: "approve" | "deny", length: GrantLength = "task"): Settled & { done: Promise<void> } {
      const r = store.tx(() => {
        const s = settle(store, actionId, decision === "approve" ? "approved" : "denied");
        if (s.ok && decision === "approve") approved?.(s.action, length);
        return s;
      });
      if (!r.ok) return { ...r, done: Promise.resolve() };
      if (r.action.waits === "stage") return { ...r, done: decision === "approve" ? apply(r.action) : Promise.resolve() };
      if (r.requeue) runner.start(r.requeue);
      return { ...r, done: Promise.resolve() };
    },

    /**
     * Settles the calls the user saw: denials at once, approvals oldest first, each claimed only when its turn comes, so a restart
     * part way leaves the rest waiting rather than "may have run". Returns how many were still open; `done` resolves after the last.
     */
    decideAll(approve: string[], deny: string[]): { count: number; done: Promise<void> } {
      const denied = deny.filter((id) => runner.decide(id, "deny").ok).length;
      const ids = new Set(approve);
      const open = store.allPending().filter((a) => ids.has(a.id));
      const each = async () => {
        for (const a of open) await runner.decide(a.id, "approve").done;
      };
      // Approvals queue behind each other, so a second tap cannot run a later call before an earlier one finishes.
      return { count: denied + open.length, done: open.length ? (applying = applying.then(each, each)) : Promise.resolve() };
    },

    /** Expires a pending action whose time ran out; the run goes on without the call. */
    expire(actionId: string): Settled {
      const r = settle(store, actionId, "expired");
      if (r.ok && r.requeue) runner.start(r.requeue);
      return r;
    },

    /** Replaces the user message at `seq` and everything after it, then answers the new text. */
    async retry(taskId: string, seq: number, text: string, requestId: string) {
      await halt(taskId);
      const run = store.tx(() => {
        const target = store.events(taskId, seq - 1)[0];
        if (target?.seq !== seq || target.type !== "message.user") throw new NotFound("That message is no longer in the task.");
        const parked = store.liveRun(taskId);
        if (parked) store.finishRun(parked.id, "aborted");
        store.truncate(taskId, seq);
        // A run that started before the cut lost its ending with it.
        const rest = store.events(taskId);
        const started = rest.findLast((e) => e.type === "run.started");
        if (started?.type === "run.started" && !rest.some((e) => e.seq > started.seq && e.type === "run.finished"))
          store.append(taskId, "run.finished", { runId: started.data.runId, status: "aborted", usage: NO_USAGE }, started.data.runId);
        store.claimRequest(taskId, requestId);
        // A title still taken from the first message follows its edit; one the user set stays.
        if (!rest.some((e) => e.type === "message.user") && store.task(taskId)?.title === titleOf(target.data.text)) store.setTitle(taskId, titleOf(text));
        // The edited message keeps the files sent with the original.
        const attachments = target.data.attachments;
        store.append(taskId, "message.user", { text, requestId, ...(attachments?.length ? { attachments } : {}) });
        return store.queueRun(taskId, "message");
      });
      runner.start(run);
    },

    async compact(taskId: string): Promise<CompactResult> {
      if (store.liveRun(taskId) || compacting.has(taskId)) throw new Busy("The task is running. Stop it or wait, then compact.");
      compacting.add(taskId);
      try {
        return await compact(deps, taskId, AbortSignal.timeout(deps.limits().compactMinutes * 60_000));
      } finally {
        compacting.delete(taskId);
      }
    },

    /** Resolves once no loop is running here; for shutdown and tests. */
    idle: () => Promise.all([...live.values()].map((l) => l.done)).then(() => {}),
  };
  return runner;
}
