// Typed settings, stored as columns on the home row. Limits have a recommended value; going past it warns, nothing caps it.
import { z } from "zod";
import type { QuietHours, Settings as Limits, SettingsState } from "@cortex/shared";
import type { Store } from "../store/index.ts";

const n = (max: number) => z.number().int().min(1).max(max);

export const Settings = z.object({
  sessionDays: n(365).describe("Days a sign-in lasts on one device, and an app's sign-in cookie (default 30)"),
  jobsPerTask: n(10_000).describe("Background jobs one task may run at once before a warning"),
  jobMinutes: n(525_600).describe("Minutes a background job runs before a warning"),
  jobLogMb: n(1_000_000).describe("Size of a job's log, in MB, before a warning"),
  jobRunsInARow: n(10_000).describe("Runs started by job and child notices in a row before the task waits for a reply"),
  trashDays: n(36_500).describe("Days a deleted folder stays in Trash"),
  appDays: n(3650).describe("Days a kept app runs after it starts or is extended"),
});
export type Settings = z.infer<typeof Settings>;

export const RECOMMENDED: Limits = { jobsPerTask: 10, jobMinutes: 30, jobLogMb: 50, jobRunsInARow: 5, trashDays: 30, appDays: 7 };

const LIMIT_KEYS = Object.keys(RECOMMENDED) as (keyof Limits)[];

export type SettingsApi = ReturnType<typeof createSettings>;

export class Invalid extends Error {}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const validZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

/** Minutes past midnight at `at` in the zone. */
export function minuteOfDay(at: number, timeZone: string): number {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const n = (t: string) => Number(p.find((x) => x.type === t)?.value ?? 0);
  return n("hour") * 60 + n("minute");
}

/** Whether `at` falls in the window; a window past midnight (22:00 to 07:00) wraps. */
export function inQuiet(q: QuietHours | null, at: number): boolean {
  if (!q) return false;
  const m = minuteOfDay(at, q.timeZone);
  const [s, e] = [q.start, q.end].map((t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3)));
  return s! <= e! ? m >= s! && m < e! : m >= s! || m < e!;
}

export function createSettings(store: Store) {
  const get = (): Settings => {
    const h = store.home();
    return { sessionDays: h.sessionDays, jobsPerTask: h.jobsPerTask, jobMinutes: h.jobMinutes, jobLogMb: h.jobLogMb, jobRunsInARow: h.jobRunsInARow, trashDays: h.trashDays, appDays: h.appDays };
  };
  const state = (): SettingsState => {
    const s = get();
    return { values: Object.fromEntries(LIMIT_KEYS.map((k) => [k, s[k]])) as Limits, recommended: RECOMMENDED };
  };
  const timeZone = () => store.home().timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const quiet = (): QuietHours | null => {
    const h = store.home();
    return h.quietStart && h.quietEnd ? { start: h.quietStart, end: h.quietEnd, timeZone: timeZone() } : null;
  };
  return {
    get,
    state,
    /** The zone cron schedules and quiet hours use: the one saved from a browser, else this machine's. */
    timeZone,
    savedTimeZone: () => store.home().timeZone,
    quiet,
    isQuiet: (at: number) => inQuiet(quiet(), at),
    setTimeZone(tz: string) {
      if (!validZone(tz)) throw new Invalid(`${tz} is not a time zone.`);
      store.setHome({ timeZone: tz });
      store.changed("push", "zone");
    },
    /** Null turns quiet hours off. */
    setQuiet(q: { start: string; end: string } | null) {
      if (q && (!HHMM.test(q.start) || !HHMM.test(q.end))) throw new Invalid("Enter times as HH:MM, such as 22:00.");
      if (q && q.start === q.end) throw new Invalid("Quiet hours need a start and an end that differ.");
      store.setHome({ quietStart: q?.start ?? null, quietEnd: q?.end ?? null });
      store.changed("push", "quiet");
    },
    update(patch: Partial<Settings>): SettingsState {
      store.setHome(Settings.partial().parse(patch));
      return state();
    },
  };
}
