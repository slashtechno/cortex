// Records an input and queues the run it starts: submit for what the user or a parent task asks, notify for the rest. Driving runs, and replacing a message already sent, is the runner's job.
import { MAX_TITLE, clip, count, taskMessage, taskRef, type ChildStatus, type JobStatus, type NoticeSource, type RunTrigger, type TaskEvent, type ScheduleRef } from "@cortex/shared";
import type { Store, Run, Task } from "../store/index.ts";
import { closeOpen, settle } from "../gate/index.ts";

export type Tasks = ReturnType<typeof createTasks>;

export type Notice = { source: NoticeSource; text: string; requestId: string; ref?: string; job?: JobStatus; child?: ChildStatus; schedule?: ScheduleRef; hops?: number };

const RESULT_CHARS = 4000;
/** The title a task takes from its first message. */
export const titleOf = (text: string) => clip(text.replace(/\s+/g, " ").trim(), MAX_TITLE);

/** The text a child's run ended with, for its parent. */
function childResult(taskId: string, events: TaskEvent[], status: string): string {
  const last = events.findLast((e) => e.type === "message.assistant" && e.data.text.trim());
  const text = last?.type === "message.assistant" ? last.data.text.trim() : "";
  if (status === "error") {
    const end = events.findLast((e) => e.type === "run.finished");
    return `Failed: ${end?.data.error || "the run failed."}${text ? `\nLast reply:\n${text}` : ""}`;
  }
  if (status === "aborted") return `Stopped before finishing.${text ? `\nLast reply:\n${text}` : ""}`;
  if (!text) return "Finished with no reply.";
  return text.length > RESULT_CHARS ? `${text.slice(0, RESULT_CHARS)}\n[Cut at ${RESULT_CHARS} characters; read_task /t/${taskId} has the rest.]` : text;
}

export function createTasks(o: { store: Store; onQueued: (run: Run) => void; maxHops: () => number }) {
  const { store } = o;

  const tasks = {
    /**
     * Appends the message and queues a run if none is live. The message supersedes the task's pending calls, asked or staged, so a
     * reply such as "all but that one" is answered with a fresh set, never on top of the old one. A repeated requestId does nothing.
     */
    submit(taskId: string, input: { text: string; requestId: string; attachments?: string[] }) {
      const run = store.tx(() => {
        if (!store.claimRequest(taskId, input.requestId)) return null;
        const live = store.liveRun(taskId);
        if (live && !live.attended) store.setRunAttended(live.id);
        if (live?.status === "parked") closeOpen(store, taskId, "a new message arrived first", live.id);
        for (const a of store.stagedActions(taskId)) settle(store, a.id, "expired");
        const { attachments, ...message } = input;
        store.append(taskId, "message.user", { ...message, ...(attachments?.length ? { attachments } : {}) });
        if (!store.task(taskId)?.title) store.setTitle(taskId, titleOf(input.text));
        if (live?.status === "parked") return store.unparkRun(live.id) ? { ...live, status: "queued" as const } : null;
        return live ? null : store.queueRun(taskId, "message");
      });
      if (run) store.afterCommit(() => o.onQueued(run));
    },

    /**
     * Appends a notice once per requestId. An idle task starts a run; a running one reads it at its next step;
     * a parked one keeps waiting and reads it after the decision. With `run` false it only appends.
     * A scheduled run is unattended: what would ask is staged for later.
     */
    notify(taskId: string, n: Notice, trigger: RunTrigger, run = true): boolean {
      let queued: Run | null = null;
      const fresh = store.tx(() => {
        if (!store.task(taskId) || !store.claimRequest(taskId, n.requestId)) return false;
        const { requestId: _drop, ...data } = n;
        store.append(taskId, "notice", data);
        if (!run || store.liveRun(taskId)) return true;
        queued = store.queueRun(taskId, trigger, trigger !== "schedule");
        return true;
      });
      if (queued) {
        const run: Run = queued;
        store.afterCommit(() => o.onQueued(run));
      }
      return fresh;
    },

    /** Goes on from where a failed or stopped run ended, keeping everything in the log; a task already at work is left alone. */
    resume(taskId: string) {
      if (!store.liveRun(taskId)) tasks.notify(taskId, { source: "system", text: "Resumed by the user. Continue from where this stopped.", requestId: crypto.randomUUID() }, "message");
    },

    /**
     * Sends text from one task to another as a notice, never as the user's words; `callId` makes a rerun call send once.
     * Two tasks answering each other would never end, so a message counts the ones that led to it since the user wrote; reports
     * that answer nothing always count one, however many arrive.
     */
    message(from: Task, toId: string, text: string, callId: string): { ok: boolean; output: string } {
      const to = store.task(toId);
      if (!to) return { ok: false, output: `NOT SENT: there is no task ${toId}.` };
      if (to.id === from.id) return { ok: false, output: "NOT SENT: this is the task itself." };
      if (to.kind === "child") return { ok: false, output: "NOT SENT: a child task hears only from its parent, through agent with its task id." };
      const read = store.events(from.id).findLast((e) => e.type === "message.user" || (e.type === "notice" && e.data.source === "task"));
      const hops = ((read?.type === "notice" && read.data.hops) || 0) + 1;
      const max = o.maxHops();
      if (max > 0 && hops > max) return { ok: false, output: `NOT SENT: tasks have answered each other ${count(max, "time")} without the user (Settings, Limits). It can go on once they write here.` };
      const sender = store.task(from.id) ?? from;
      tasks.notify(to.id, { source: "task", ref: from.id, requestId: `task:${from.id}:${callId}`, text: taskMessage(sender.title, from.id, text), hops }, "task");
      return { ok: true, output: `Sent to "${to.title || "Untitled"}" (/t/${to.id}).` };
    },

    /** Creates a child task in the parent's project and sends it its instructions. */
    spawnChild(parent: Task, o2: { title: string; prompt: string }): Task {
      const child = store.createTask({
        projectId: parent.projectId,
        providerId: parent.providerId,
        model: parent.model,
        mode: store.task(parent.id)?.mode ?? parent.mode,
        browser: store.task(parent.id)?.browser ?? null,
        kind: "child",
        parentId: parent.id,
        title: titleOf(o2.title) || titleOf(o2.prompt),
      });
      tasks.submit(child.id, { text: o2.prompt, requestId: `child-start:${child.id}` });
      return child;
    },

    /** The child a parent names, by id or /t/ link; null when it is not one of its own. */
    ownChild(parent: Task, ref: string): Task | null {
      const child = store.task(taskRef(ref));
      return child?.parentId === parent.id ? child : null;
    },

    /** A parent's next instructions to one of its own children, which runs on them and reports back as before; `callId` makes a rerun call send once. */
    continueChild(parent: Task, childId: string, prompt: string, callId: string) {
      const child = tasks.ownChild(parent, childId);
      if (!child) return { ok: false as const, output: `NOT SENT: ${childId} is not a child task of this one.` };
      // A new message would close the approval the child waits on.
      if (store.liveRun(child.id)?.status === "parked") return { ok: false as const, output: `NOT SENT: "${child.title}" waits for the user to approve a step; it reports back once they answer.` };
      tasks.submit(child.id, { text: prompt, requestId: `child-start:${child.id}:${callId}` });
      return { ok: true as const, task: child };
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
            text: `Child task "${child.title}" ${state === "done" ? "finished" : state}:\n${childResult(c.taskId, store.events(c.taskId), c.status)}`,
          },
          "child",
          // Whoever stopped it decides what comes next, so a stop never starts the parent.
          state !== "stopped",
        );
      }
    },
  };
  return tasks;
}
