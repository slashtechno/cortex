// Claims queued runs and drives them through the loop; owns stop, resume and delete-while-running.
import type { Delta } from "@cortex/shared";
import type { Store, Run } from "../store/index.ts";
import type { ModelProvider } from "../ports/model.ts";
import { runLoop } from "../loop/index.ts";

export type Runner = ReturnType<typeof createRunner>;

export function createRunner(o: { store: Store; model: ModelProvider; bootId: string; onDelta: (taskId: string, d: Delta | null) => void }) {
  const { store } = o;
  const live = new Map<string, AbortController>();

  return {
    start(run: Run) {
      if (!store.claimRun(run.id, o.bootId)) return;
      const ctl = new AbortController();
      live.set(run.taskId, ctl);
      void runLoop({ store, model: o.model, onDelta: o.onDelta }, run, ctl.signal).finally(() => live.delete(run.taskId));
    },

    stop(taskId: string) {
      live.get(taskId)?.abort();
    },

    /** Resumes runs a previous process left unfinished. */
    resume() {
      for (const run of store.requeueOrphans(o.bootId)) this.start(run);
    },

    /** Stops the task's run and deletes the task with everything it owns. */
    remove(taskId: string) {
      live.get(taskId)?.abort();
      store.deleteTask(taskId);
    },
  };
}
