// Wake rows: watches, follow-ups and routines, the cursor of source items each has seen, and its last result.
import type { Database } from "bun:sqlite";
import type { Resource, WakeKind, WakeSchedule, WakeSource } from "@cortex/shared";
import { newId } from "./db.ts";

export type Wake = {
  id: string;
  projectId: string;
  createdBy: "user" | "agent";
  originTaskId: string | null;
  title: string;
  instruction: string;
  filter: string;
  schedule: WakeSchedule;
  nextAt: number | null;
  source: WakeSource | null;
  cursor: string[];
  targetTaskId: string | null;
  notify: boolean;
  enabled: boolean;
  lastAt: number | null;
  lastStatus: "surfaced" | "quiet" | "ran" | "failed" | null;
  lastResult: string | null;
  createdAt: number;
};

/** A follow-up runs in its task; a watch reads a source; a routine runs in a new task each time. */
export const wakeKind = (w: Pick<Wake, "source" | "targetTaskId">): WakeKind => (w.targetTaskId ? "follow-up" : w.source ? "watch" : "routine");

export type WakeRow = Omit<Wake, "id" | "cursor" | "lastAt" | "lastStatus" | "lastResult" | "createdAt">;

type Row = {
  id: string;
  project_id: string;
  created_by: "user" | "agent";
  origin_task_id: string | null;
  title: string;
  instruction: string;
  filter: string;
  schedule: string;
  next_at: number | null;
  source: string | null;
  cursor: string;
  target_task_id: string | null;
  notify: number;
  enabled: number;
  last_at: number | null;
  last_status: Wake["lastStatus"];
  last_result: string | null;
  created_at: number;
};

const toWake = (r: Row): Wake => ({
  id: r.id,
  projectId: r.project_id,
  createdBy: r.created_by,
  originTaskId: r.origin_task_id,
  title: r.title,
  instruction: r.instruction,
  filter: r.filter,
  schedule: JSON.parse(r.schedule),
  nextAt: r.next_at,
  source: r.source ? JSON.parse(r.source) : null,
  cursor: JSON.parse(r.cursor),
  targetTaskId: r.target_task_id,
  notify: !!r.notify,
  enabled: !!r.enabled,
  lastAt: r.last_at,
  lastStatus: r.last_status,
  lastResult: r.last_result,
  createdAt: r.created_at,
});

const COLUMNS: Record<keyof WakeRow, string> = {
  projectId: "project_id",
  createdBy: "created_by",
  originTaskId: "origin_task_id",
  title: "title",
  instruction: "instruction",
  filter: "filter",
  schedule: "schedule",
  nextAt: "next_at",
  source: "source",
  targetTaskId: "target_task_id",
  notify: "notify",
  enabled: "enabled",
};
const encode = (k: keyof WakeRow, v: unknown) => (k === "schedule" || (k === "source" && v) ? JSON.stringify(v) : typeof v === "boolean" ? (v ? 1 : 0) : (v ?? null));

export function createWakeRows(db: Database, now: () => number, changed: (resource: Resource, id: string) => void) {
  const wake = (id: string): Wake | null => {
    const r = db.query<Row, [string]>("SELECT * FROM wakes WHERE id = ?").get(id);
    return r ? toWake(r) : null;
  };
  return {
    wake,

    wakes(): Wake[] {
      return db.query<Row, []>("SELECT * FROM wakes ORDER BY enabled DESC, next_at IS NULL, next_at, created_at").all().map(toWake);
    },

    createWake(w: WakeRow): Wake {
      const id = newId("w");
      const keys = Object.keys(COLUMNS) as (keyof WakeRow)[];
      db.run(`INSERT INTO wakes (id, ${keys.map((k) => COLUMNS[k]).join(", ")}, created_at, updated_at) VALUES (?, ${keys.map(() => "?").join(", ")}, ?, ?)`, [
        id,
        ...keys.map((k) => encode(k, w[k])),
        now(),
        now(),
      ] as never[]);
      changed("wake", id);
      return wake(id)!;
    },

    updateWake(id: string, patch: Partial<WakeRow>) {
      const keys = Object.keys(patch) as (keyof WakeRow)[];
      if (!keys.length) return;
      db.run(`UPDATE wakes SET ${keys.map((k) => `${COLUMNS[k]} = ?`).join(", ")}, updated_at = ? WHERE id = ?`, [...keys.map((k) => encode(k, patch[k])), now(), id] as never[]);
      changed("wake", id);
    },

    deleteWake(id: string): boolean {
      const ok = db.run("DELETE FROM wakes WHERE id = ?", [id]).changes > 0;
      if (ok) changed("wake", id);
      return ok;
    },

    /** Enabled wakes whose time has come, oldest due first. */
    dueWakes(at: number): Wake[] {
      return db.query<Row, [number]>("SELECT * FROM wakes WHERE enabled = 1 AND next_at IS NOT NULL AND next_at <= ? ORDER BY next_at").all(at).map(toWake);
    },

    /** Moves `next_at` on from the value the caller saw; false when another tick already did. A null next turns the wake off. */
    advanceWake(id: string, seen: number, next: number | null): boolean {
      const ok = db.run("UPDATE wakes SET next_at = ?, enabled = CASE WHEN ? IS NULL THEN 0 ELSE enabled END, updated_at = ? WHERE id = ? AND next_at = ?", [next, next, now(), id, seen]).changes > 0;
      if (ok) changed("wake", id);
      return ok;
    },

    setWakeCursor(id: string, cursor: string[]) {
      db.run("UPDATE wakes SET cursor = ? WHERE id = ?", [JSON.stringify(cursor), id]);
    },

    setWakeResult(id: string, status: NonNullable<Wake["lastStatus"]>, result: string) {
      db.run("UPDATE wakes SET last_at = ?, last_status = ?, last_result = ? WHERE id = ?", [now(), status, result, id]);
      changed("wake", id);
    },
  };
}
