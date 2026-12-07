// Typed settings, stored as columns on the home row. Each limit has a recommended value and bounds; the UI warns past the recommended one.
import { z } from "zod";
import { RECOMMENDED_LIMITS, type QuietHours, type Settings as Limits, type SettingsState } from "@cortex/shared";
import type { Store } from "../store/index.ts";

const n = (min: number, max: number) => z.number().int().min(min).max(max);

export const Settings = z.object({
  sessionDays: n(1, 365).describe("Days a sign-in lasts on one device (default 30)"),
  maxSteps: n(0, 10_000).describe("Model steps one run takes before it stops with an error; 0 is no limit"),
  commandSeconds: n(5, 3600).describe("Seconds a bash command runs before it continues as a background job"),
  reviewerSeconds: n(5, 600).describe("Seconds the Auto reviewer has to decide before the call asks"),
  // At least 50 so a compaction, which keeps up to 30% of the window, always frees room; at most 95 so a request still fits.
  compactAt: n(50, 95).describe("Percent of the model's window past which a run compacts its context"),
  resultShare: n(5, 50).describe("Percent of the model's window one tool result may take"),
  resultChars: n(2000, 1_000_000).describe("Characters one tool result may take, whatever the window"),
  hostedWindow: n(4000, 10_000_000).describe("Context window, in tokens, assumed when the provider does not report one"),
  memoryTokens: n(100, 20_000).describe("Estimated tokens of memory notes loaded into a new task, at most"),
  jobsPerTask: n(1, 10_000).describe("Background jobs one task may run at once before a warning"),
  jobMinutes: n(1, 525_600).describe("Minutes a background job runs before a warning"),
  jobLogMb: n(1, 1_000_000).describe("Size of a job's log, in MB, before a warning"),
  jobRunsInARow: n(1, 10_000).describe("Runs started by job and child notices in a row before the task waits for a reply"),
  scanFiles: n(0, 1_000_000).describe("Files a task's folder may hold for a command's changed files to be listed; 0 lists none"),
  watchItems: n(1, 100).describe("New items one watch check reads; the rest wait for the next check"),
  stageHours: n(1, 720).describe("Hours a staged action waits for Apply or Discard"),
  appDays: n(1, 3650).describe("Days a kept app runs after it starts or is extended"),
  trashDays: n(1, 36_500).describe("Days a deleted folder stays in Trash"),
  jobDays: n(1, 365).describe("Days a finished job stays in Activity"),
  backupsKept: n(1, 365).describe("Nightly backups kept"),
});
export type Settings = z.infer<typeof Settings>;

export const RECOMMENDED = RECOMMENDED_LIMITS;

const LIMIT_KEYS = Object.keys(RECOMMENDED) as (keyof Limits)[];
const BOUNDS = Object.fromEntries(LIMIT_KEYS.map((k) => [k, { min: Settings.shape[k].minValue!, max: Settings.shape[k].maxValue! }])) as SettingsState["bounds"];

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
function minuteOfDay(at: number, timeZone: string): number {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const n = (t: string) => Number(p.find((x) => x.type === t)?.value ?? 0);
  return n("hour") * 60 + n("minute");
}

/** Whether `at` falls in the window; a window past midnight (22:00 to 07:00) wraps. */
function inQuiet(q: QuietHours | null, at: number): boolean {
  if (!q) return false;
  const m = minuteOfDay(at, q.timeZone);
  const [s, e] = [q.start, q.end].map((t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3)));
  return s! <= e! ? m >= s! && m < e! : m >= s! || m < e!;
}

export function createSettings(store: Store) {
  const get = (): Settings => {
    const h = store.home();
    return { sessionDays: h.sessionDays, ...(Object.fromEntries(LIMIT_KEYS.map((k) => [k, h[k]])) as Limits) };
  };
  const state = (): SettingsState => {
    const s = get();
    return { values: Object.fromEntries(LIMIT_KEYS.map((k) => [k, s[k]])) as Limits, recommended: RECOMMENDED, bounds: BOUNDS };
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
