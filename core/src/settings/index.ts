// Typed settings, stored as columns on the home row. Each limit has a recommended value and bounds.
import { z } from "zod";
import { MAX_ATTACHMENTS, MAX_UPLOAD_BYTES, RECOMMENDED_LIMITS, type Settings as Limits, type SettingsState, type TimeZoneState } from "@cortex/shared";
import type { Store } from "../store/index.ts";

const n = (min: number, max: number) => z.number().int().min(min).max(max);

export const Settings = z.object({
  sessionDays: n(1, 365).describe("Days a sign-in lasts on one device (default 30)"),
  maxSteps: n(0, 10_000),
  commandSeconds: n(5, 3600),
  reviewerSeconds: n(5, 600),
  // At least 50 so a compaction, which keeps up to 30% of the window, always frees room; at most 95 so a request still fits.
  compactAt: n(50, 95),
  resultShare: n(5, 50),
  hostedWindow: n(4000, 10_000_000),
  memoryTokens: n(100, 20_000),
  jobRunsInARow: n(1, 10_000),
  trashDays: n(1, 36_500),
  runDays: n(1, 36_500),
  backupsKept: n(1, 365),
  volumeWarnPct: n(1, 100),
  uploadMb: n(10, MAX_UPLOAD_BYTES / 1024 ** 2),
  connectionMinutes: n(1, 240),
  attachments: n(1, MAX_ATTACHMENTS),
  everyMinutes: n(1, 60),
  calendarMb: n(1, 50),
  browserIdleMinutes: n(5, 240),
  noticeSeconds: n(10, 600),
  compactMinutes: n(2, 60),
} satisfies Record<keyof Limits | "sessionDays", z.ZodNumber>);
export type Settings = z.infer<typeof Settings>;

const LIMIT_KEYS = Object.keys(RECOMMENDED_LIMITS) as (keyof Limits)[];
const BOUNDS = Object.fromEntries(LIMIT_KEYS.map((k) => [k, { min: Settings.shape[k].minValue!, max: Settings.shape[k].maxValue! }])) as SettingsState["bounds"];

export type SettingsApi = ReturnType<typeof createSettings>;

export class Invalid extends Error {}

const UTC = "UTC";
const UTC_NAMES = new Set([UTC, "Etc/UTC", "Etc/GMT", "GMT"]);

export const validZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

/** This machine's zone, which TZ sets; a container without TZ says UTC. */
const machineZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function createSettings(store: Store) {
  const get = (): Settings => {
    const h = store.home();
    return { sessionDays: h.sessionDays, ...(Object.fromEntries(LIMIT_KEYS.map((k) => [k, h[k]])) as Limits) };
  };
  const state = (): SettingsState => {
    const s = get();
    return { values: Object.fromEntries(LIMIT_KEYS.map((k) => [k, s[k]])) as Limits, bounds: BOUNDS };
  };
  /** The saved zone, else the server's when it names one other than UTC, else UTC. */
  const zoneState = (): TimeZoneState => {
    const saved = store.home().timeZone;
    if (saved) return { zone: saved, source: "saved" };
    const server = machineZone();
    return server && !UTC_NAMES.has(server) && validZone(server) ? { zone: server, source: "server" } : { zone: UTC, source: "default" };
  };
  const timeZone = () => zoneState().zone;
  return {
    get,
    state,
    /** The zone schedules, Home's times and the agent's clock use. */
    timeZone,
    zoneState,
    setTimeZone(tz: string) {
      if (!validZone(tz)) throw new Invalid(`${tz} is not a time zone.`);
      store.setHome({ timeZone: tz });
      store.changed("zone", "zone");
    },
    update(patch: Partial<Settings>): SettingsState {
      store.setHome(Settings.partial().parse(patch));
      return state();
    },
  };
}
