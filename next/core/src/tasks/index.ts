// The one way work starts: submit records input and queues a run. Driving runs is the runner's job.
import type { Store, Run } from "../store/index.ts";
import { closeOpen } from "../gate/index.ts";

export type Tasks = ReturnType<typeof createTasks>;

export function createTasks(o: { store: Store; onQueued: (run: Run) => void }) {
  const { store } = o;
  return {
    /** Appends the message and queues a run if none is live. A reply to a parked task supersedes its pending calls. A repeated requestId does nothing. */
    submit(taskId: string, input: { text: string; requestId: string }) {
      const run = store.tx(() => {
        if (!store.claimRequest(taskId, input.requestId)) return null;
        const live = store.liveRun(taskId);
        if (live?.status === "parked") closeOpen(store, taskId, "Not run: a new message arrived first.", live.id);
        store.append(taskId, "message.user", input);
        if (!store.task(taskId)?.title) store.setTitle(taskId, input.text.replace(/\s+/g, " ").slice(0, 80));
        if (live?.status === "parked") return store.unparkRun(live.id) ? { ...live, status: "queued" as const } : null;
        return live ? null : store.queueRun(taskId, "message");
      });
      if (run) o.onQueued(run);
    },
  };
}
