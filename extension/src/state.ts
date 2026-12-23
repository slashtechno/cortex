// What outlives the service worker: the Cortex to work for, the sites always allowed and whether it is off on disk, the tabs it works in for as long as Chrome runs.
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
type Session = { tasks?: Tasks; group?: number; now?: Record<string, number[]> };

export const local = {
  get: () => chrome.storage.local.get<Local>(["cortex", "sites", "off"]),
  set: (v: Local) => chrome.storage.local.set(v),
  forget: () => chrome.storage.local.remove("cortex"),
};
export const session = {
  get: () => chrome.storage.session.get<Session>(["tasks", "group", "now"]),
  set: (v: Session) => chrome.storage.session.set(v),
};

/** Every page of a Cortex. */
export const pagesOf = (url: string) => [`${url}/*`];

/** What the popup shows. `asks`: sites a task waits for. `share`: the site of the tab in front, when it could be shared and is not. */
export type PopupState = {
  url: string | null;
  connection: string | null;
  status: LinkStatus;
  off: boolean;
  tabs: number;
  always: string[];
  now: string[];
  asks: string[];
  share: string | null;
};
export type PopupRequest =
  | { ask: "state"; tab?: number }
  | { ask: "connect"; cortex: Cortex }
  | { ask: "switch"; off: boolean }
  | { ask: "allow"; site: string; length: "now" | "always" }
  | { ask: "remove"; site: string }
  | { ask: "share"; tab: number; site: string };
export type PopupReply = PopupState | { error: string };
