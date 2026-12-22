// The sites the user allows Cortex here, kept in the extension's own storage. Only its popup adds to them: Cortex can ask, never allow.
import { siteOf } from "@cortex/shared";
import { local } from "./state.ts";

export function createSites() {
  let list: string[] = [];
  // Signed in to Cortex, a task could approve its own requests.
  let own: string | null = null;
  const save = (next: string[]) => ((list = next.sort()), local.set({ sites: list }));
  /** What could be allowed: a site as it is written, and not allowed yet. */
  const open = (site: string) => siteOf(`https://${site}`) === site && site !== own && !list.includes(site);

  return {
    /** Again whenever the Cortex to work for changes. */
    async load() {
      const { cortex, sites = [] } = await local.get();
      own = cortex ? siteOf(cortex.url) : null;
      list = sites.filter((s) => s !== own);
    },
    list: () => list,
    allows: (url: string) => list.includes(siteOf(url) ?? ""),
    open,
    allow: async (site: string) => void (open(site) && (await save([...list, site]))),
    remove: (site: string) => save(list.filter((s) => s !== site)),
    clear: () => save([]),
  };
}
