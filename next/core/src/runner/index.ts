// Claims queued runs and drives them through the loop; owns stop, resume, approvals, edit-and-retry, compaction and delete-while-running.
import type { CompactResult, Delta } from "@cortex/shared";
import type { Run, Store } from "../store/index.ts";
import type { ModelProvider } from "../ports/model.ts";
import type { Box } from "../ports/box.ts";
import { closeOpen, settle, type Settled } from "../gate/index.ts";
import { compact, runLoop, type LoopDeps } from "../loop/index.ts";

export type Runner = ReturnType<typeof createRunner>;

export class Busy extends Error {}
export class NotFound extends Error {}

const NO_USAGE = { input: 0, cached: 0, output: 0 };

export function createRunner(o: { store: Store; model: ModelProvider; box: Box; tools: LoopDeps["tools"]; bootId: string; onDelta: (taskId: string, d: Delta | null) => void }) {
  const { store } = o;
  const live = new Map<string, { ctl: AbortController; done: Promise<void> }>();
  const compacting = new Set<string>();
  const deps = { store, model: o.model, box: o.box, tools: o.tools, onDelta: o.onDelta };

  const drive = (run: Run) => {
    const ctl = new AbortController();
    const done = runLoop(deps, run, ctl.signal).finally(() => live.get(run.taskId)?.ctl === ctl && live.delete(run.taskId));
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
      if (store.claimRun(run.id, o.bootId)) drive(run);
    },

    /** Aborts a running loop; a parked or queued run is ended here, its open calls closed. */
    stop(taskId: string) {
      const l = live.get(taskId);
      if (l) return void l.ctl.abort();
      store.tx(() => {
        const run = store.liveRun(taskId);
        if (!run || run.status === "running") return;
        closeOpen(store, taskId, "Not run: the task was stopped.", run.id);
        store.append(taskId, "run.finished", { runId: run.id, status: "aborted", usage: NO_USAGE }, run.id);
        store.finishRun(run.id, "aborted");
      });
    },

    /** Takes over runs an earlier process left queued or running. */
    resume() {
      for (const run of store.orphans(o.bootId)) if (store.takeOver(run.id, run.owner, o.bootId)) drive({ ...run, status: "running", owner: o.bootId });
    },

    /** Approves or denies a pending action. The approved call runs inside the re-queued run, before its next model step. */
    decide(actionId: string, decision: "approve" | "deny"): Settled {
      const r = settle(store, actionId, decision === "approve" ? "approved" : "denied");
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

    /** Stops the task's run and deletes the task with everything it owns. */
    async remove(taskId: string) {
      const l = live.get(taskId);
      l?.ctl.abort();
      store.deleteTask(taskId);
      await l?.done;
    },

    /** Resolves once no loop is running here; for shutdown and tests. */
    idle: () => Promise.all([...live.values()].map((l) => l.done)).then(() => {}),
  };
  return runner;
}
