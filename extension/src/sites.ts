// The sites the user allows Cortex here. Chrome keeps the list as this extension's own site permissions, which only a click of the user's can add to.
import { covers, siteOf } from "@cortex/shared";
import { local, type Cortex } from "./state.ts";

export const patternOf = (site: string) => ({ origins: [`https://${site}/*`] });

/** The host in a permission's pattern, `*` included. One for a single port is a Cortex address, never a site. */
const siteIn = (pattern: string) => (pattern === "<all_urls>" ? "*" : (/^(?:https|\*):\/\/([^/:]+)\//.exec(pattern)?.[1] ?? null));

export function createSites() {
  let list: string[] = [];
  // Cortex's address has a permission too, for the script, but a task there could approve its own requests.
  let own: string | null = null;
  const allows = (site: string | null) => site !== null && site !== own && covers(list, site);

  return {
    async load() {
      const { cortex } = await local.get();
      own = cortex ? new URL(cortex.url).hostname : null;
      const { origins = [] } = await chrome.permissions.getAll();
      list = [...new Set(origins.map(siteIn))].filter((s) => s !== null && s !== own).sort() as string[];
    },
    list: () => list,
    allows: (url: string) => allows(siteOf(url)),
    /** What could be allowed next: a site as it is written, and not allowed yet. */
    open: (site: string) => siteOf(`https://${site}`) === site && site !== own && !allows(site),
    /** Takes every permission back, but not that of the Cortex about to be connected. */
    async clear(keep?: Cortex) {
      const { origins = [] } = await chrome.permissions.getAll();
      // One at a time: Chrome refuses the whole list for one it may not take back.
      for (const origin of origins)
        if (!keep || !URL.canParse(origin) || new URL(origin).hostname !== new URL(keep.url).hostname) await chrome.permissions.remove({ origins: [origin] }).catch(() => {});
    },
  };
}
