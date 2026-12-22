// What outlives the service worker: the Cortex to work for, the allowed sites and Stop on disk, the tabs it works in for as long as Chrome runs.
import type { LinkFromCore, LinkFromProgram } from "@cortex/shared";

/** `name`: what the user called this browser. `connection`: Cortex's id for it, once it has answered. */
export type Cortex = { url: string; name: string; connection?: string };
/** Tabs by task. */
export type Tasks = Record<string, number[]>;
export type LinkStatus = "offline" | "online" | "outdated";

/** Between the script in the Cortex tab and the worker: `open` when its socket is, `stop` to end it, else the link's own messages. */
export const LINK_PORT = "link";
export type FromPage = LinkFromCore | { type: "open" };
export type ToPage = LinkFromProgram | { type: "stop" };

type Local = { cortex?: Cortex; sites?: string[]; stopped?: boolean };
/** `asked`: the Cortex being connected while Chrome asks about its address. */
type Session = { tasks?: Tasks; group?: number; asked?: Cortex };

export const local = {
  get: () => chrome.storage.local.get<Local>(["cortex", "sites", "stopped"]),
  set: (v: Local) => chrome.storage.local.set(v),
  forget: () => chrome.storage.local.remove("cortex"),
};
export const session = {
  get: () => chrome.storage.session.get<Session>(["tasks", "group", "asked"]),
  set: (v: Session) => chrome.storage.session.set(v),
  answered: () => chrome.storage.session.remove("asked"),
};

/** The permission for a Cortex's address, which its script needs. */
export const originsOf = (url: string) => ({ origins: [`${url}/*`] });

/** What the popup shows. `asks`: sites a task waits for. `offer`: the site in front, when it could be allowed. */
export type PopupState = {
  host: string | null;
  url: string | null;
  connection: string | null;
  status: LinkStatus;
  stopped: boolean;
  tabs: number;
  sites: string[];
  asks: string[];
  offer: string | null;
};
export type PopupRequest = { ask: "state"; front?: string } | { ask: "connect" } | { ask: "allow" | "remove"; site: string } | { ask: "stop"; stopped: boolean } | { ask: "forget" };
export type PopupReply = PopupState | { error: string };
