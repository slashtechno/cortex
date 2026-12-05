// Claims queued runs and drives them through the loop; owns stop, resume, approvals, edit-and-retry, compaction and delete-while-running.
import type { CompactResult } from "@cortex/shared";
import type { Run } from "../store/index.ts";
import { closeOpen, settle, type Settled } from "../gate/index.ts";
import { compact, runLoop, type LoopDeps } from "../loop/index.ts";

export type Runner = ReturnType<typeof createRunner>;

export class Busy extends Error {}
export class NotFound extends Error {}

const NO_USAGE = { input: 0, cached: 0, output: 0 };

const HALT_WAIT_MS = 10_000;

/** `afterRun` hears each loop that ends here, finished or parked; child tasks report to their parents through it. */
export function createRunner(o: LoopDeps & { bootId: string; afterRun?: (taskId: string) => void }) {
  const { store, bootId, afterRun, ...rest } = o;
  const live = new Map<string, { ctl: AbortController; done: Promise<void> }>();
  const compacting = new Set<string>();
  const deps: LoopDeps = { store, ...rest };

  const drive = (run: Run) => {
    const ctl = new AbortController();
    const done = runLoop(deps, run, ctl.signal).finally(() => {
      if (live.get(run.taskId)?.ctl === ctl) live.delete(run.taskId);
      if (store.task(run.taskId)) afterRun?.(run.taskId);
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

  const runner = {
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

    /** Aborts a running loop; a parked or queued run is ended here, its open calls closed. */
    stop(taskId: string) {
      const l = live.get(taskId);
      if (l) return void l.ctl.abort();
      store.tx(() => {
        const run = store.liveRun(taskId);
        if (!run || run.status === "running") return;
        closeOpen(store, taskId, "the task was stopped", run.id);
        store.append(taskId, "run.finished", { runId: run.id, status: "aborted", usage: NO_USAGE }, run.id);
        store.finishRun(run.id, "aborted");
      });
    },

    /** Takes over runs an earlier process left queued or running. */
    resume() {
      for (const run of store.orphans(bootId)) if (store.takeOver(run.id, run.owner, bootId)) drive({ ...run, status: "running", owner: bootId });
    },

    /** Approves or denies a pending action. The approved call runs inside the re-queued run, before its next model step. */
    decide(actionId: string, decision: "approve" | "deny"): Settled {
      const r = settle(store, actionId, decision === "approve" ? "approved" : "denied");
      if (r.ok && r.requeue) runner.start(r.requeue);
      return r;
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
        // The title comes from the first message, so editing that one renames the task.
        if (!rest.some((e) => e.type === "message.user")) store.setTitle(taskId, text.replace(/\s+/g, " ").slice(0, 80));
        store.append(taskId, "message.user", { text, requestId });
        return store.queueRun(taskId, "message");
      });
      runner.start(run);
    },

    async compact(taskId: string): Promise<CompactResult> {
      if (store.liveRun(taskId) || compacting.has(taskId)) throw new Busy("The task is running. Stop it or wait, then compact.");
      compacting.add(taskId);
      try {
        return await compact(deps, taskId, AbortSignal.timeout(10 * 60_000));
      } finally {
        compacting.delete(taskId);
      }
    },

    /** Resolves once no loop is running here; for shutdown and tests. */
    idle: () => Promise.all([...live.values()].map((l) => l.done)).then(() => {}),
  };
  return runner;
}
