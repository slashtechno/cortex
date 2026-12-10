// Typed settings, stored as columns on the home row. Each limit has a recommended value and bounds; the UI warns past the recommended one.
import { z } from "zod";
import { RECOMMENDED_LIMITS, type Settings as Limits, type SettingsState, type TimeZoneState } from "@cortex/shared";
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
  jobRunsInARow: n(1, 10_000).describe("Runs started by job, child and other-task notices in a row before the task waits for a reply"),
  appDays: n(1, 3650).describe("Days a kept app runs after it starts or is extended"),
  trashDays: n(1, 36_500).describe("Days a deleted folder stays in Trash"),
  backupsKept: n(1, 365).describe("Nightly backups kept"),
});
export type Settings = z.infer<typeof Settings>;

export const RECOMMENDED = RECOMMENDED_LIMITS;

const LIMIT_KEYS = Object.keys(RECOMMENDED) as (keyof Limits)[];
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

/** `machineZone`: for tests. */
export function createSettings(store: Store, o: { machineZone?: () => string } = {}) {
  const get = (): Settings => {
    const h = store.home();
    return { sessionDays: h.sessionDays, ...(Object.fromEntries(LIMIT_KEYS.map((k) => [k, h[k]])) as Limits) };
  };
  const state = (): SettingsState => {
    const s = get();
    return { values: Object.fromEntries(LIMIT_KEYS.map((k) => [k, s[k]])) as Limits, recommended: RECOMMENDED, bounds: BOUNDS };
  };
  /** The saved zone, else the server's when it names one other than UTC, else UTC. */
  const zoneState = (): TimeZoneState => {
    const saved = store.home().timeZone;
    if (saved) return { zone: saved, saved, source: "saved" };
    const server = (o.machineZone ?? machineZone)();
    return server && !UTC_NAMES.has(server) && validZone(server) ? { zone: server, saved, source: "server" } : { zone: UTC, saved, source: "default" };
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
