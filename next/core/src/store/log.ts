// The task log: append inside a transaction, listeners after commit, and the one truncation edit-and-retry needs.
import type { Database } from "bun:sqlite";
import type { EventData, EventType, TaskEvent } from "@cortex/shared";

type EventRow = { seq: number; type: EventType; data: string; at: number };

const toEvent = (r: EventRow) => ({ seq: r.seq, type: r.type, data: JSON.parse(r.data), at: r.at }) as TaskEvent;

export function createLog(db: Database, now: () => number) {
  const listeners = new Set<(taskId: string, e: TaskEvent) => void>();
  const resetListeners = new Set<(taskId: string) => void>();
  let pending: (() => void)[] = [];
  let depth = 0;

  /** Runs `fn` in one transaction (nested calls join the outer one); listeners hear its events only after commit. */
  const tx = <T>(fn: () => T): T => {
    if (depth > 0) return fn();
    depth++;
    try {
      const out = db.transaction(fn)();
      const done = pending;
      pending = [];
      for (const notify of done) notify();
      return out;
    } catch (err) {
      pending = [];
      throw err;
    } finally {
      depth--;
    }
  };

  function append<K extends EventType>(taskId: string, type: K, data: EventData[K], runId?: string | null): TaskEvent {
    return tx(() => {
      const at = now();
      const row = db.query<{ seq: number }, [number, string]>("UPDATE tasks SET seq = seq + 1, updated_at = ? WHERE id = ? RETURNING seq").get(at, taskId);
      if (!row) throw new Error(`No task ${taskId}`);
      db.run("INSERT INTO events (task_id, seq, run_id, type, data, at) VALUES (?, ?, ?, ?, ?, ?)", [taskId, row.seq, runId ?? null, type, JSON.stringify(data), at]);
      const event = { seq: row.seq, type, data, at } as TaskEvent;
      pending.push(() => listeners.forEach((l) => l(taskId, event)));
      return event;
    });
  }

  return {
    tx,
    append,
    onEvent(fn: (taskId: string, e: TaskEvent) => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    /** Heard after a truncation commits: open views of the task must take a fresh snapshot. */
    onReset(fn: (taskId: string) => void) {
      resetListeners.add(fn);
      return () => void resetListeners.delete(fn);
    },
    events(taskId: string, after = 0): TaskEvent[] {
      return db.query<EventRow, [string, number]>("SELECT seq, type, data, at FROM events WHERE task_id = ? AND seq > ? ORDER BY seq").all(taskId, after).map(toEvent);
    },
    /** Deletes events from `seq` on and bumps the epoch. `tasks.seq` keeps counting up, so an old client can never mistake new events for ones it has. */
    truncate(taskId: string, seq: number) {
      tx(() => {
        db.run("DELETE FROM events WHERE task_id = ? AND seq >= ?", [taskId, seq]);
        db.run("UPDATE actions SET state = 'expired', settled_at = ? WHERE task_id = ? AND state = 'pending' AND seq >= ?", [now(), taskId, seq]);
        db.run("UPDATE tasks SET epoch = epoch + 1, updated_at = ? WHERE id = ?", [now(), taskId]);
        pending.push(() => resetListeners.forEach((l) => l(taskId)));
      });
    },
  };
}
