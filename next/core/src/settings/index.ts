// Typed settings, stored as columns on the home row. Limits have a recommended value; going past it warns, nothing caps it.
import { z } from "zod";
import type { Settings as Limits, SettingsState } from "@cortex/shared";
import type { Store } from "../store/index.ts";

const n = (max: number) => z.number().int().min(1).max(max);

export const Settings = z.object({
  sessionDays: n(365),
  jobsPerTask: n(10_000),
  jobMinutes: n(525_600),
  jobLogMb: n(1_000_000),
  jobRunsInARow: n(10_000),
  trashDays: n(36_500),
});
export type Settings = z.infer<typeof Settings>;

export const RECOMMENDED: Limits = { jobsPerTask: 10, jobMinutes: 30, jobLogMb: 50, jobRunsInARow: 5, trashDays: 30 };

const LIMIT_KEYS = Object.keys(RECOMMENDED) as (keyof Limits)[];

export type SettingsApi = ReturnType<typeof createSettings>;

export function createSettings(store: Store) {
  const get = (): Settings => {
    const h = store.home();
    return { sessionDays: h.sessionDays, jobsPerTask: h.jobsPerTask, jobMinutes: h.jobMinutes, jobLogMb: h.jobLogMb, jobRunsInARow: h.jobRunsInARow, trashDays: h.trashDays };
  };
  const state = (): SettingsState => {
    const s = get();
    return { values: Object.fromEntries(LIMIT_KEYS.map((k) => [k, s[k]])) as Limits, recommended: RECOMMENDED };
  };
  return {
    get,
    state,
    update(patch: Partial<Settings>): SettingsState {
      store.setHome(Settings.partial().parse(patch));
      return state();
    },
  };
}
