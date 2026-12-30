// What the user has yet to read in a task: its newest result or failure since they last looked, or the one they marked unread.
import type { Database } from "bun:sqlite";
import { listsFound, type Resource, type TaskEvent } from "@cortex/shared";
import { toEvent, type EventRow } from "./event.ts";
import { runReply } from "./schedules.ts";

/** `failedRun`: the run that failed, when that is what is unread. */
export type Unseen = { taskId: string; title: string; seq: number; at: number; text: string; failedRun: string | null };

/** What an event gives the user to read: a run's reply or error, or a schedule's list, which no model writes; null for anything else. */
function resultOf(db: Database, taskId: string, e: TaskEvent): string | null {
  if (e.type === "notice") return listsFound(e.data) ? e.data.text : null;
  if (e.type !== "run.finished" || e.data.status === "aborted") return null;
  if (e.data.status === "error") return e.data.error || "The run failed.";
  const said = db.query<EventRow, [string, string]>("SELECT seq, type, data, at FROM events WHERE task_id = ? AND run_id = ? AND type = 'message.assistant' ORDER BY seq");
  return runReply(said.all(taskId, e.data.runId).map(toEvent), e.data.runId);
}

/** Keeps a task's mark in step with an event being appended, in the same transaction. Whether anyone is watching is for the open page to say, by clearing it. */
export function markUnseen(db: Database, taskId: string, e: TaskEvent) {
  if (e.type !== "message.user" && e.type !== "notice" && e.type !== "run.finished") return;
  const set = (seq: number | null) => db.run("UPDATE tasks SET unseen_seq = ? WHERE id = ?", [seq, taskId]);
  // Whoever writes in a task has read it.
  if (e.type === "message.user") return set(null);
  const done = e.type === "run.finished" && e.data.status === "done";
  // A child's reply goes to its parent; only its failure is the user's to see.
  const forParent = done && !!db.query("SELECT 1 FROM tasks WHERE id = ? AND kind = 'child'").get(taskId);
  if (!forParent && resultOf(db, taskId, e) !== null) set(e.seq);
  // A run that succeeds settles an earlier failure, not an earlier result.
  else if (done)
    db.run("UPDATE tasks SET unseen_seq = NULL WHERE id = ?1 AND unseen_seq IN (SELECT seq FROM events WHERE task_id = ?1 AND type = 'run.finished' AND json_extract(data, '$.status') = 'error')", [
      taskId,
    ]);
}

export function createUnseenRows(db: Database, changed: (resource: Resource, id: string) => void) {
  return {
    /** Every task's unread result, newest first. */
    unseen(): Unseen[] {
      return db
        .query<EventRow & { id: string; title: string }, []>(
          "SELECT t.id, t.title, e.seq, e.type, e.data, e.at FROM tasks t JOIN events e ON e.task_id = t.id AND e.seq = t.unseen_seq ORDER BY e.at DESC",
        )
        .all()
        .map((r) => {
          const e = toEvent(r);
          return { taskId: r.id, title: r.title, seq: r.seq, at: r.at, text: resultOf(db, r.id, e) ?? "", failedRun: e.type === "run.finished" && e.data.status === "error" ? e.data.runId : null };
        });
    },

    /** Marks a task's newest result unread again; false when it has none. A failure a later run settled is not one. */
    unread(id: string): boolean {
      let settled = false;
      const ended = db.query<EventRow, [string]>("SELECT seq, type, data, at FROM events WHERE task_id = ? AND type IN ('run.finished', 'notice') ORDER BY seq DESC").all(id);
      const last = ended.map(toEvent).find((e) => {
        if (e.type === "run.finished" && e.data.status === "done") settled = true;
        return !(settled && e.type === "run.finished" && e.data.status === "error") && resultOf(db, id, e) !== null;
      });
      if (!last) return false;
      db.run("UPDATE tasks SET unseen_seq = ? WHERE id = ?", [last.seq, id]);
      changed("task", id);
      return true;
    },

    /** The user saw a task up to `seq`; what came after stays unread. */
    seen(id: string, seq: number) {
      if (db.run("UPDATE tasks SET unseen_seq = NULL WHERE id = ? AND unseen_seq <= ?", [id, seq]).changes) changed("task", id);
    },
  };
}
