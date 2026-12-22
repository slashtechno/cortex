// The state of one of the user's own browsers, in the words every screen uses.
import type { LinkState } from "@cortex/shared";

export function browserStatus(l: LinkState): { word: string; className: string } {
  if (l.outdated) return { word: "Extension out of date", className: "text-signal-ink" };
  if (!l.online) return { word: "Offline", className: "text-ink-3" };
  return l.stopped ? { word: "Stopped in the browser", className: "text-signal-ink" } : { word: "Online", className: "text-ok" };
}
