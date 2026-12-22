// What outlives the service worker: the pairing and Stop on disk, the tabs Cortex works in for as long as Chrome runs.

export type Pairing = { url: string; connection: string; key: string };
/** Tabs by task, with the sites core last said the task may use. */
export type Tasks = Record<string, { sites: string[]; tabs: number[] }>;
export type LinkStatus = "offline" | "online" | "unknown" | "outdated";

type Local = { pairing?: Pairing; stopped?: boolean };
type Session = { tasks?: Tasks; group?: number };

export const local = {
  get: () => chrome.storage.local.get<Local>(["pairing", "stopped"]),
  set: (v: Local) => chrome.storage.local.set(v),
  forget: () => chrome.storage.local.remove("pairing"),
};
export const session = {
  get: () => chrome.storage.session.get<Session>(["tasks", "group"]),
  set: (v: Session) => chrome.storage.session.set(v),
};

/** What the popup shows. */
export type PopupState = { host: string | null; url: string | null; status: LinkStatus; stopped: boolean; sites: string[]; tabs: number };
export type PopupRequest = { ask: "state" } | { ask: "pair"; url: string; code: string } | { ask: "stop"; stopped: boolean } | { ask: "forget" };
export type PopupReply = PopupState | { error: string };
