// Which sites agents may use. Chrome keeps the list and enforces it: without its permission for a site, this
// extension cannot see or touch a page there, whatever Cortex asks for.

export type Saved = {
  /** Sites that sessions wait for, as Cortex last said. */
  asked?: string[];
  /** Sites allowed until the tab group or the browser closes. */
  temporary?: string[];
};

/** Where Cortex is, with the token that says which browser this is. Cortex put it in the download. */
export async function findLink(): Promise<string> {
  const file = await fetch(chrome.runtime.getURL("cortex.json"));
  return (await file.json()).link;
}

export const load = () => chrome.storage.local.get() as Promise<Saved>;
export const save = (changes: Saved) => chrome.storage.local.set(changes);

/** Must fit within one entry of optional_host_permissions in the manifest, or Chrome refuses it. */
const pattern = (site: string) => `*://${site}/*`;

export const isAllowed = (site: string) => chrome.permissions.contains({ origins: [pattern(site)] });
export const disallow = (site: string) => chrome.permissions.remove({ origins: [pattern(site)] });

export async function allowedSites(): Promise<string[]> {
  const { origins = [] } = await chrome.permissions.getAll();
  return origins.map(siteIn);
}

export const siteIn = (pattern: string) => pattern.replace(/^.*:\/\//, "").replace(/\/.*$/, "");

/** Has Chrome ask the user. This needs a click, and may close the popup, so all else is done before or in background.ts. */
export function allow(site: string, { temporary = [] }: Saved) {
  save({ temporary: [...temporary, site] });
  return chrome.permissions.request({ origins: [pattern(site)] });
}

/** Keeps a site until the user removes it. */
export async function keep(site: string) {
  const { temporary = [] } = await load();
  await save({ temporary: temporary.filter((other) => other !== site) });
}

export async function endTemporary() {
  const { temporary = [] } = await load();
  await Promise.all(temporary.map(disallow));
  await save({ temporary: [] });
}
