// The sites Cortex may use here: always, until the user removes them, or for now, until the tabs that used them have left Cortex's group. Only the user adds one; Cortex can ask, never allow.
import { siteOf } from "@cortex/shared";
import { local, session } from "./state.ts";

export type Sites = ReturnType<typeof createSites>;

export function createSites() {
  let always: string[] = [];
  /** The tabs that used each; none yet for one allowed ahead of its tab. */
  let now: Record<string, number[]> = {};
  // Signed in to Cortex, a task could approve its own requests.
  let own: string | null = null;
  const keep = () => local.set({ sites: always });
  const hold = () => session.set({ now });
  const has = (site: string) => always.includes(site) || site in now;
  /** One exact host, as it is written, that is not Cortex's own. */
  const valid = (site: string) => siteOf(`https://${site}`) === site && site !== own;

  return {
    /** Again whenever the Cortex to work for changes. */
    async load() {
      const { cortex, sites = [] } = await local.get();
      own = cortex ? siteOf(cortex.url) : null;
      always = sites.filter((s) => s !== own);
      now = (await session.get()).now ?? {};
      await this.unused();
    },
    always: () => always,
    now: () => Object.keys(now).sort(),
    /** The site of an address, when it could be allowed. */
    site(url: string | undefined): string | null {
      const site = siteOf(url ?? "");
      return site === own ? null : site;
    },
    /** A site Cortex may ask for: not allowed yet. */
    open: (site: string) => valid(site) && !has(site),
    allows: (url: string) => has(siteOf(url) ?? ""),
    async allow(site: string, length: "now" | "always", tab?: number) {
      if (!valid(site) || always.includes(site)) return;
      if (length === "now") now[site] = [...(now[site] ?? []), ...(tab === undefined ? [] : [tab])];
      else {
        delete now[site];
        always = [...always, site].sort();
        await keep();
      }
      await hold();
    },
    /** Ends what was allowed for now and no tab has used: one site, or all. */
    async unused(only?: string) {
      for (const site of only ? [only] : Object.keys(now)) if (!now[site]?.length) delete now[site];
      await hold();
    },
    async remove(site: string) {
      always = always.filter((s) => s !== site);
      delete now[site];
      await Promise.all([keep(), hold()]);
    },
    /** A tab of Cortex's is on this address. */
    async used(tab: number, url: string) {
      const tabs = now[siteOf(url) ?? ""];
      if (!tabs || tabs.includes(tab)) return;
      tabs.push(tab);
      await hold();
    },
    /** A tab left Cortex: what only it used is over. */
    async left(tab: number) {
      for (const [site, tabs] of Object.entries(now)) {
        if (!tabs.includes(tab)) continue;
        now[site] = tabs.filter((t) => t !== tab);
        if (!now[site].length) delete now[site];
      }
      await hold();
    },
    async clear() {
      always = [];
      now = {};
      await Promise.all([keep(), hold()]);
    },
  };
}
