// The sites the user allows Cortex here, kept in the extension's own storage. Only its popup adds to them: Cortex can ask, never allow.
import { siteOf } from "@cortex/shared";
import { local } from "./state.ts";

export function createSites() {
  let list: string[] = [];
  const save = (next: string[]) => ((list = next.sort()), local.set({ sites: list }));
  /** What could be allowed: a site as it is written, and not allowed yet. */
  const open = (site: string) => siteOf(`https://${site}`) === site && !list.includes(site);

  return {
    load: async () => void (list = (await local.get()).sites ?? []),
    list: () => list,
    allows: (url: string) => list.includes(siteOf(url) ?? ""),
    open,
    allow: async (site: string) => void (open(site) && (await save([...list, site]))),
    remove: (site: string) => save(list.filter((s) => s !== site)),
    clear: () => save([]),
  };
}
