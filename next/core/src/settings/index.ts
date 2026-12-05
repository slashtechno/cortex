// Typed settings, stored as columns on the home row.
import { z } from "zod";
import type { Store } from "../store/index.ts";

export const Settings = z.object({
  sessionDays: z.number().int().min(1).max(365),
});
export type Settings = z.infer<typeof Settings>;

export function createSettings(store: Store) {
  return {
    get(): Settings {
      const h = store.home();
      return { sessionDays: h.sessionDays };
    },
    update(patch: Partial<Settings>): Settings {
      const next = Settings.partial().parse(patch);
      store.setHome(next);
      return this.get();
    },
  };
}
