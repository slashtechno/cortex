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

/** What is drawn in a tab Cortex works in, for as long as the port of this name is open. Places are in the page's own pixels. */
export const MARKS_PORT = "marks";
export type Mark = { mark: "move" | "press"; x: number; y: number } | { mark: "hidden"; hidden: boolean };

type Local = { cortex?: Cortex; sites?: string[]; off?: boolean };
type Session = { tasks?: Tasks; taken?: number[]; group?: number; now?: Record<string, number[]> };

export const local = {
  get: () => chrome.storage.local.get<Local>(null),
  set: (v: Local) => chrome.storage.local.set(v),
  forget: () => chrome.storage.local.remove("cortex"),
};
export const session = {
  get: () => chrome.storage.session.get<Session>(null),
  set: (v: Session) => chrome.storage.session.set(v),
};

/** Every page of a Cortex. */
export const pagesOf = (url: string) => [`${url}/*`];

/** What the popup shows. `asks`: sites a task waits for. `share`: the site of the tab in front, when it could be shared and is not. `shared`: it is in Cortex's group. */
export type PopupState = {
  url: string | null;
  connection: string | null;
  status: LinkStatus;
  off: boolean;
  tabs: number;
  /** A task works in one of them now. */
  working: boolean;
  always: string[];
  now: string[];
  asks: string[];
  share: string | null;
  shared: boolean;
};
export type PopupRequest =
  | { ask: "state"; tab?: number }
  | { ask: "connect"; cortex: Cortex }
  | { ask: "switch"; off: boolean }
  | { ask: "allow"; site: string; length: "now" | "always" }
  | { ask: "remove"; site: string }
  | { ask: "share"; tab: number; site: string }
  | { ask: "unshare"; tab: number };
export type PopupReply = PopupState | { error: string };
