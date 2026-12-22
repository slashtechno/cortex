// What outlives the service worker: the Cortex to work for, the sites always allowed and the switch on disk, the tabs it works in for as long as Chrome runs.
import type { LinkFromCore, LinkFromProgram } from "@cortex/shared";

/** `name`: what the user called this browser. `connection`: Cortex's id for it, once it has answered. */
export type Cortex = { url: string; name: string; connection?: string };
/** The tabs in Cortex's group, by task. */
export type Tasks = Record<string, number[]>;
export type LinkStatus = "offline" | "online" | "outdated";

/** Between the script in the Cortex tab and the worker: `open` when its socket is, `stop` to end it, else the link's own messages. */
export const LINK_PORT = "link";
export type FromPage = LinkFromCore | { type: "open" };
export type ToPage = LinkFromProgram | { type: "stop" };

type Local = { cortex?: Cortex; sites?: string[]; off?: boolean };
/** `asked`: the Cortex being connected while Chrome asks about its address. */
type Session = { tasks?: Tasks; group?: number; now?: Record<string, number[]>; asked?: Cortex };

export const local = {
  get: () => chrome.storage.local.get<Local>(["cortex", "sites", "off"]),
  set: (v: Local) => chrome.storage.local.set(v),
  forget: () => chrome.storage.local.remove("cortex"),
};
export const session = {
  get: () => chrome.storage.session.get<Session>(["tasks", "group", "now", "asked"]),
  set: (v: Session) => chrome.storage.session.set(v),
  answered: () => chrome.storage.session.remove("asked"),
};

/** The permission for a Cortex's address, which its script needs. */
export const originsOf = (url: string) => ({ origins: [`${url}/*`] });

/** What the popup shows. `asks`: sites a task waits for. `front`: the tab in front, when it could be shared. */
export type PopupState = {
  host: string | null;
  url: string | null;
  connection: string | null;
  status: LinkStatus;
  off: boolean;
  tabs: number;
  always: string[];
  now: string[];
  asks: string[];
  front: { site: string; shared: boolean; always: boolean } | null;
};
export type PopupRequest =
  | { ask: "state"; tab?: number }
  | { ask: "connect" }
  | { ask: "switch"; off: boolean }
  | { ask: "forget" }
  | { ask: "allow"; site: string; length: "now" | "always" }
  | { ask: "remove"; site: string }
  | { ask: "share"; tab: number; site: string }
  | { ask: "unshare"; tab: number };
export type PopupReply = PopupState | { error: string };
