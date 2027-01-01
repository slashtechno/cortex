// Which sites agents may use. Chrome lets this extension into every site, so background.ts checks this list before it
// does anything. Only the popup adds to it: Cortex can ask for a site, but not allow one.

/** Where Cortex is, with the token that says which browser this is. Cortex put it in the download. */
export async function findLink(): Promise<string> {
  const file = await fetch(chrome.runtime.getURL("cortex.json"));
  return (await file.json()).link;
}

const { local, session } = chrome.storage;
local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" }); // not for what runs inside a page

type Sites = {
  /** Until the user removes them. */
  always: string[];
  /** Until the tab group or the browser closes. Chrome itself forgets these with the browser. */
  temporary: string[];
};

export async function loadSites(): Promise<Sites> {
  const { always = [] } = await local.get<Partial<Sites>>();
  const { temporary = [] } = await session.get<Partial<Sites>>();
  return { always, temporary };
}

export async function allowedSites() {
  const { always, temporary } = await loadSites();
  return [...always, ...temporary].sort();
}

export const isAllowed = async (site: string) => (await allowedSites()).includes(site);

/** One change at a time, or the second would undo the first. */
const change = (how: (sites: Sites) => Partial<Sites>) =>
  navigator.locks.request("sites", async () => {
    const before = await loadSites();
    const { always, temporary } = { ...before, ...how(before) };
    await local.set({ always });
    await session.set({ temporary });
  });

const without = (sites: string[], site: string) => sites.filter((other) => other !== site);

export const allow = (site: string) =>
  change(({ temporary }) => ({ temporary: [...without(temporary, site), site] }));

export const allowAlways = (site: string) =>
  change(({ always, temporary }) => ({
    always: [...without(always, site), site],
    temporary: without(temporary, site),
  }));

export const disallow = (site: string) =>
  change(({ always, temporary }) => ({ always: without(always, site), temporary: without(temporary, site) }));

export const endTemporary = () => change(() => ({ temporary: [] }));

/** Sites that sessions wait for, as Cortex last said. */
export const saveAsked = (asked: string[]) => session.set({ asked });
export const loadAsked = async () => (await session.get<{ asked?: string[] }>()).asked ?? [];
