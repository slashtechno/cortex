import { randomUUID } from "node:crypto";
import { changed } from "../changes.ts";
import { db, setSetting } from "../db.ts";
import type { Defaults } from "../sessions/defaults.ts";
import { zoneOf } from "../time.ts";
import { isOnce, nextTime } from "./timing.ts";

export type Schedule = {
  id: string;
  user_id: string;
  text: string;
  timing: string;
  /** Either the session it goes on in, or how it starts a new one each time. */
  session_id: string | null;
  start: Start | null;
  paused: number;
  next_at: number | null;
  last_id: string | null;
  created_at: number;
};

/** A model and mode only where they differ from those of the box. */
export type Start = { box: string; folder: string } & Defaults;

export type NewSchedule = Omit<Schedule, "id" | "user_id" | "paused" | "next_at" | "last_id" | "created_at">;

type Row = Omit<Schedule, "start"> & { start: string | null };
const parse = (row: Row): Schedule => ({ ...row, start: row.start && JSON.parse(row.start) });

export const listSchedules = (userId: string) =>
  (
    db
      .prepare("SELECT * FROM schedules WHERE user_id = ? ORDER BY paused, next_at IS NULL, next_at")
      .all(userId) as Row[]
  ).map(parse);

/** Only finds what belongs to the user. */
export function findSchedule(userId: string, id: string) {
  const row = db.prepare("SELECT * FROM schedules WHERE id = ? AND user_id = ?").get(id, userId);
  return row && parse(row as Row);
}

export const dueSchedules = (now: number) =>
  (db.prepare("SELECT * FROM schedules WHERE paused = 0 AND next_at <= ?").all(now) as Row[]).map(parse);

/** Creates a schedule, or replaces what one does when given its id. */
export function saveSchedule(userId: string, input: NewSchedule, id: string = randomUUID().slice(0, 8)) {
  const next = nextTime(input.timing, zoneOf(userId));
  if (next === null) throw new Error("That time has passed, or never comes");
  db.prepare(
    `INSERT INTO schedules (id, user_id, text, timing, session_id, start, next_at, created_at)
     VALUES (@id, @userId, @text, @timing, @session_id, @start, @next, @now)
     ON CONFLICT (id) DO UPDATE SET text = @text, timing = @timing, session_id = @session_id,
       start = @start, next_at = @next
     WHERE user_id = @userId`,
  ).run({ ...input, start: input.start && JSON.stringify(input.start), id, userId, next, now: Date.now() });
  changed(userId, "schedules");
  return findSchedule(userId, id)!;
}

/** Sets the time zone in the user's profile. Schedules move along, but what is due stays due, and a time that
 * would be past there stays as it was. */
export function setZone(userId: string, zone: string) {
  setSetting(userId, "timeZone", zone);
  for (const { id, timing, next_at } of listSchedules(userId))
    if (next_at && next_at > Date.now())
      db.prepare("UPDATE schedules SET next_at = ? WHERE id = ?").run(nextTime(timing, zone) ?? next_at, id);
  changed(userId, "schedules");
}

export function pauseSchedule(schedule: Schedule, paused: boolean) {
  // Times that went by while it was paused were not wanted.
  const next = nextTime(schedule.timing, zoneOf(schedule.user_id));
  if (!paused && next === null) throw new Error("That time has passed, or never comes. Choose another.");
  db.prepare("UPDATE schedules SET paused = ?, next_at = ? WHERE id = ?").run(
    Number(paused),
    next,
    schedule.id,
  );
  changed(schedule.user_id, "schedules");
}

/** Sets the next time. A schedule without one is finished, and its session shows what came of it. */
export function markRun(schedule: Schedule, sessionId: string) {
  const next = nextTime(schedule.timing, zoneOf(schedule.user_id));
  // One that was due is done, even if its time is still to come in a zone the user has moved to since.
  const done = isOnce(schedule.timing) && schedule.next_at !== null && schedule.next_at <= Date.now();
  if (done || next === null) return deleteSchedule(schedule);
  db.prepare("UPDATE schedules SET last_id = ?, next_at = ? WHERE id = ?").run(sessionId, next, schedule.id);
  changed(schedule.user_id, "schedules");
}

export function deleteSchedule(schedule: Schedule) {
  db.prepare("DELETE FROM schedules WHERE id = ?").run(schedule.id);
  changed(schedule.user_id, "schedules");
}
