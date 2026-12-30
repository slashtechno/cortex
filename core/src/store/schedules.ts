// Schedule rows, the cursor of source items each has seen, and its last result.
import type { Database } from "bun:sqlite";
import { isQuietReply, listsFound, withoutQuietToken, type EventData, type Mode, type Resource, type Timing, type ScheduleSource, type TaskEvent } from "@cortex/shared";
import { newId } from "./db.ts";

export type Schedule = {
  id: string;
  projectId: string;
  createdBy: "user" | "agent";
  originTaskId: string | null;
  title: string;
  instruction: string;
  filter: string;
  timing: Timing;
  nextAt: number | null;
  source: ScheduleSource | null;
  cursor: string[];
  /** The task its runs continue; null starts a new task each time. */
  targetTaskId: string | null;
  notify: boolean;
  enabled: boolean;
  /** The approval mode of the tasks it starts. */
  mode: Mode;
  /** The browser of the tasks it starts. */
  browser: string | null;
  lastAt: number | null;
  lastStatus: "surfaced" | "quiet" | "ran" | "failed" | null;
  lastResult: string | null;
  lastTaskId: string | null;
  createdAt: number;
};

/** What a scheduled run that ended without text reports. */
const NO_REPLY = "Finished without a reply.";

/** What a run said to the user: its newest reply that is not the quiet one, as a run may answer several schedules; null when it found nothing worth their time. */
export function runReply(events: TaskEvent[], runId: string): string | null {
  const said = events.flatMap((e) => (e.type === "message.assistant" && e.data.runId === runId && e.data.text.trim() ? [e.data] : []));
  // Text beside a call is the work under way, unless the run never said more.
  const replies = said.filter((m) => !m.toolCalls.length);
  const texts = (replies.length ? replies : said.slice(-1)).map((m) => m.text.trim());
  if (!texts.length) return NO_REPLY;
  const last = texts.findLast((t) => !isQuietReply(t));
  return last === undefined ? null : withoutQuietToken(last) || null;
}

/** The schedules a run answered: those due since the run before it ended, whatever started it. A list asks nothing, so it is not one. */
export function answeredBy(events: TaskEvent[], runId: string): string[] {
  const end = events.findLastIndex((e) => e.type === "run.finished" && e.data.runId === runId);
  const upTo = events.slice(0, end < 0 ? undefined : end);
  const since = upTo.slice(upTo.findLastIndex((e) => e.type === "run.finished") + 1);
  return [...new Set(since.flatMap((e) => (e.type === "notice" && e.data.source === "schedule" && e.data.ref && !listsFound(e.data) ? [e.data.ref] : [])))];
}

export type ScheduleRow = Omit<Schedule, "id" | "cursor" | "lastAt" | "lastStatus" | "lastResult" | "lastTaskId" | "createdAt">;

type Row = {
  id: string;
  project_id: string;
  created_by: "user" | "agent";
  origin_task_id: string | null;
  title: string;
  instruction: string;
  filter: string;
  timing: string;
  next_at: number | null;
  source: string | null;
  cursor: string;
  target_task_id: string | null;
  notify: number;
  enabled: number;
  mode: Mode;
  browser: string | null;
  last_at: number | null;
  last_status: Schedule["lastStatus"];
  last_result: string | null;
  last_task_id: string | null;
  created_at: number;
};

const toSchedule = (r: Row): Schedule => ({
  id: r.id,
  projectId: r.project_id,
  createdBy: r.created_by,
  originTaskId: r.origin_task_id,
  title: r.title,
  instruction: r.instruction,
  filter: r.filter,
  timing: JSON.parse(r.timing),
  nextAt: r.next_at,
  source: r.source ? JSON.parse(r.source) : null,
  cursor: JSON.parse(r.cursor),
  targetTaskId: r.target_task_id,
  notify: !!r.notify,
  enabled: !!r.enabled,
  mode: r.mode,
  browser: r.browser,
  lastAt: r.last_at,
  lastStatus: r.last_status,
  lastResult: r.last_result,
  lastTaskId: r.last_task_id,
  createdAt: r.created_at,
});

const COLUMNS: Record<keyof ScheduleRow, string> = {
  projectId: "project_id",
  createdBy: "created_by",
  originTaskId: "origin_task_id",
  title: "title",
  instruction: "instruction",
  filter: "filter",
  timing: "timing",
  nextAt: "next_at",
  source: "source",
  targetTaskId: "target_task_id",
  notify: "notify",
  enabled: "enabled",
  mode: "mode",
  browser: "browser",
};
const encode = (k: keyof ScheduleRow, v: unknown) => (k === "timing" || (k === "source" && v) ? JSON.stringify(v) : typeof v === "boolean" ? (v ? 1 : 0) : (v ?? null));

export function createScheduleRows(db: Database, now: () => number, changed: (resource: Resource, id: string) => void) {
  const schedule = (id: string): Schedule | null => {
    const r = db.query<Row, [string]>("SELECT * FROM schedules WHERE id = ?").get(id);
    return r ? toSchedule(r) : null;
  };
  return {
    schedule,

    schedules(): Schedule[] {
      return db.query<Row, []>("SELECT * FROM schedules ORDER BY enabled DESC, next_at IS NULL, next_at, created_at").all().map(toSchedule);
    },

    createSchedule(w: ScheduleRow): Schedule {
      const id = newId("w");
      const keys = Object.keys(COLUMNS) as (keyof ScheduleRow)[];
      db.run(`INSERT INTO schedules (id, ${keys.map((k) => COLUMNS[k]).join(", ")}, created_at, updated_at) VALUES (?, ${keys.map(() => "?").join(", ")}, ?, ?)`, [
        id,
        ...keys.map((k) => encode(k, w[k])),
        now(),
        now(),
      ] as never[]);
      changed("schedule", id);
      return schedule(id)!;
    },

    updateSchedule(id: string, patch: Partial<ScheduleRow>) {
      const keys = Object.keys(patch) as (keyof ScheduleRow)[];
      if (!keys.length) return;
      db.run(`UPDATE schedules SET ${keys.map((k) => `${COLUMNS[k]} = ?`).join(", ")}, updated_at = ? WHERE id = ?`, [...keys.map((k) => encode(k, patch[k])), now(), id] as never[]);
      changed("schedule", id);
    },

    deleteSchedule(id: string): boolean {
      const ok = db.run("DELETE FROM schedules WHERE id = ?", [id]).changes > 0;
      if (ok) changed("schedule", id);
      return ok;
    },

    /** Enabled schedules whose time has come, oldest due first. */
    dueSchedules(at: number): Schedule[] {
      return db.query<Row, [number]>("SELECT * FROM schedules WHERE enabled = 1 AND next_at IS NOT NULL AND next_at <= ? ORDER BY next_at").all(at).map(toSchedule);
    },

    /** Moves `next_at` on; a null next turns the schedule off. */
    advanceSchedule(id: string, next: number | null) {
      db.run("UPDATE schedules SET next_at = ?, enabled = CASE WHEN ? IS NULL THEN 0 ELSE enabled END, updated_at = ? WHERE id = ?", [next, next, now(), id]);
      changed("schedule", id);
    },

    /** How the run that read a schedule's latest notice ended, or null while it goes on or when none read it; a run the user starts afterwards does not count. */
    scheduleRunEnd(w: Pick<Schedule, "id" | "lastTaskId" | "targetTaskId">): EventData["run.finished"] | null {
      const taskId = w.lastTaskId ?? w.targetTaskId;
      const r = db
        .query<{ data: string }, [string | null, string]>(
          `SELECT data FROM events WHERE task_id = ?1 AND type = 'run.finished'
             AND seq > (SELECT max(seq) FROM events WHERE task_id = ?1 AND type = 'notice' AND json_extract(data, '$.ref') = ?2 AND json_extract(data, '$.schedule.instruction') != '') ORDER BY seq LIMIT 1`,
        )
        .get(taskId, w.id);
      return r && JSON.parse(r.data);
    },

    setScheduleCursor(id: string, cursor: string[]) {
      db.run("UPDATE schedules SET cursor = ? WHERE id = ?", [JSON.stringify(cursor), id]);
    },

    setScheduleResult(id: string, status: NonNullable<Schedule["lastStatus"]>, result: string | null, taskId: string | null) {
      db.run("UPDATE schedules SET last_at = ?, last_status = ?, last_result = ?, last_task_id = ? WHERE id = ?", [now(), status, result, taskId, id]);
      changed("schedule", id);
    },
  };
}
