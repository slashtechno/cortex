// What core asks of the extension in the user's own browser, over the link. Tabs belong to a task, and the extension checks every request about one against the sites the user allows there.

/** The element on Cortex's page that offers to connect a browser; its value is the name to connect as. */
export const CONNECT_ATTRIBUTE = "data-cortex-connect";
/** On the same page, `LINK_VERSION`. Never rename it: an extension of any age reads it to learn that it is out of date. */
export const VERSION_ATTRIBUTE = "data-cortex-link-version";

/** A site is an exact host, without the dot a name may end in: mail.example.com does not stand for drive.example.com. Null for anything but https, and for IP addresses and localhost, where Cortex may answer. */
export function siteOf(url: string): string | null {
  if (!URL.canParse(url)) return null;
  const u = new URL(url);
  const host = u.hostname.replace(/\.+$/, "");
  // Only the user may give a pattern, in Chrome's settings.
  if (/\*|%2a/i.test(host)) return null;
  // A parsed host whose last label is a number is always an IPv4 address.
  if (u.protocol !== "https:" || u.username || u.password || host.startsWith("[") || /(^|\.)\d+$/.test(host) || /(^|\.)localhost$/.test(host)) return null;
  return host;
}

/** Whether a site is among those allowed. The user can also give Chrome `*.example.com`, which includes example.com, or `*`. */
export const covers = (sites: string[], site: string) => sites.some((s) => s === "*" || s === site || (s.startsWith("*.") && `.${site}`.endsWith(s.slice(1))));

export type UserTab = { tab: number; url: string; title: string };

export type UserBrowserRequest =
  /** The sites tasks wait for the user to allow; replaces the last list. */
  | { op: "asks"; sites: string[] }
  | { op: "tabs"; task: string }
  | { op: "newTab"; task: string }
  | { op: "closeTab"; task: string; tab: number }
  /** A DevTools command to a tab, or to a frame of it by `session`. */
  | { op: "command"; task: string; tab: number; session?: string; method: string; params: Record<string, unknown> }
  /** The tasks still in use, sent on each connection; every other is released, since it may have ended while the browser was away. */
  | { op: "keep"; tasks: string[] }
  /** The user takes over the task's tabs for a while: nothing is attached or held until its next command. */
  | { op: "rest"; task: string }
  /** Cortex is done with the task's tabs; they stay open for the user. */
  | { op: "release"; task: string };

export type UserBrowserEvent =
  | { event: "devtools"; task: string; tab: number; session?: string; method: string; params: unknown }
  | { event: "opened"; task: string; tab: UserTab }
  | { event: "closed"; task: string; tab: number }
  /** A page tried to leave for a site that is not allowed, and was held. */
  | { event: "held"; task: string; url: string }
  /** Whether the user stopped Cortex there, and the sites they allow: sent on each connection and whenever either changes. */
  | { event: "state"; stopped: boolean; sites: string[] };

/** What the extension answers while the user has it stopped. */
export const STOPPED = "The user stopped Cortex in their browser. Do not try again; say so, and that Resume is in the extension's popup.";
