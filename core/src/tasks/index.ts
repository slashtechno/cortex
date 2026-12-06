// The one way work starts: submit records input and queues a run. Driving runs is the runner's job.
import type { ChildStatus, JobStatus, NoticeSource, TaskEvent, WakeRef } from "@cortex/shared";
import type { Store, Run, Task } from "../store/index.ts";
import { closeOpen } from "../gate/index.ts";

export type Tasks = ReturnType<typeof createTasks>;

export type Notice = { source: NoticeSource; text: string; requestId: string; ref?: string; job?: JobStatus; child?: ChildStatus; wake?: WakeRef };

const RESULT_CHARS = 4000;
const title = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 80);

/** The text a child's run ended with, for its parent. */
function childResult(events: TaskEvent[], status: string): string {
  const last = events.findLast((e) => e.type === "message.assistant" && e.data.text.trim());
  const text = last?.type === "message.assistant" ? last.data.text.trim() : "";
  if (status === "error") {
    const end = events.findLast((e) => e.type === "run.finished");
    return `Failed: ${(end?.type === "run.finished" && end.data.error) || "the run failed."}${text ? `\nLast reply:\n${text}` : ""}`;
  }
  if (status === "aborted") return `Stopped before finishing.${text ? `\nLast reply:\n${text}` : ""}`;
  if (!text) return "Finished with no reply.";
  return text.length > RESULT_CHARS ? `${text.slice(0, RESULT_CHARS)}\n[Cut at ${RESULT_CHARS} characters; the child task has the rest.]` : text;
}

export function createTasks(o: { store: Store; onQueued: (run: Run) => void; noticeRunLimit?: () => number }) {
  const { store } = o;

  const tasks = {
    /** Appends the message and queues a run if none is live. A reply to a parked task supersedes its pending calls. A repeated requestId does nothing. */
    submit(taskId: string, input: { text: string; requestId: string }) {
      const run = store.tx(() => {
        if (!store.claimRequest(taskId, input.requestId)) return null;
        const live = store.liveRun(taskId);
        if (live && !live.attended) store.setRunAttended(live.id);
        if (live?.status === "parked") closeOpen(store, taskId, "a new message arrived first", live.id);
        store.append(taskId, "message.user", input);
        if (!store.task(taskId)?.title) store.setTitle(taskId, title(input.text));
        if (live?.status === "parked") return store.unparkRun(live.id) ? { ...live, status: "queued" as const } : null;
        return live ? null : store.queueRun(taskId, "message");
      });
      if (run) store.afterCommit(() => o.onQueued(run));
    },

    /**
     * Appends a notice once per requestId. An idle task starts a run; a running one reads it at its next step;
     * a parked one keeps waiting and reads it after the decision. Past the limit of runs in a row, or with `wake` false, it only appends.
     * A wake's run is unattended: what would ask is staged for later.
     */
    notify(taskId: string, n: Notice, trigger: "job" | "child" | "wake", wake = true): boolean {
      let queued: Run | null = null;
      const fresh = store.tx(() => {
        if (!store.task(taskId) || !store.claimRequest(taskId, n.requestId)) return false;
        const { requestId: _drop, ...data } = n;
        store.append(taskId, "notice", data);
        if (!wake || store.liveRun(taskId)) return true;
        const limit = o.noticeRunLimit?.() ?? Infinity;
        const inARow = store.noticeRunsInARow(taskId);
        if (trigger !== "wake" && inARow >= limit) {
          store.append(taskId, "notice", { source: "system", text: `Not started: the last ${inARow} runs were started by jobs and child tasks. Reply to continue.` });
          return true;
        }
        queued = store.queueRun(taskId, trigger, trigger !== "wake");
        return true;
      });
      if (queued) {
        const run: Run = queued;
        store.afterCommit(() => o.onQueued(run));
      }
      return fresh;
    },

    /** Queues a run for input already in the log, unless one is live. A wake's run is unattended. */
    kick(taskId: string, trigger: "wake") {
      const run = store.tx(() => (store.task(taskId) && !store.liveRun(taskId) ? store.queueRun(taskId, trigger, false) : null));
      if (run) store.afterCommit(() => o.onQueued(run));
    },

    /** Creates a child task in the parent's project and sends it its instructions. */
    spawnChild(parent: Task, o2: { title: string; prompt: string }): Task {
      const child = store.tx(() => {
        const t = store.createTask({
          projectId: parent.projectId,
          providerId: parent.providerId,
          model: parent.model,
          mode: store.task(parent.id)?.mode ?? parent.mode,
          kind: "child",
          parentId: parent.id,
          title: title(o2.title) || title(o2.prompt),
        });
        return t;
      });
      tasks.submit(child.id, { text: o2.prompt, requestId: `child-start:${child.id}` });
      return child;
    },

    /** Tells each parent how its children's latest runs ended, once per run. Safe to call any time. */
    reportChildren(only?: string) {
      for (const c of store.finishedChildren()) {
        if (only && c.taskId !== only) continue;
        const child = store.task(c.taskId);
        if (!child) continue;
        const state: ChildStatus["state"] = c.status === "done" ? "done" : c.status === "error" ? "failed" : "stopped";
        tasks.notify(
          c.parentId,
          {
            source: "child",
            ref: c.taskId,
            requestId: `child:${c.runId}`,
            child: { id: c.taskId, state },
            text: `Child task "${child.title}" ${state === "done" ? "finished" : state}:\n${childResult(store.events(c.taskId), c.status)}`,
          },
          "child",
        );
      }
    },
  };
  return tasks;
}
