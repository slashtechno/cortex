// The browser port: one headless browser session per task, driven by page references from its accessibility snapshot, and watched or driven by the user through its live view.
/** `newTab`: a tab the step opened, which is now in front; `dialog`: an alert, confirm or prompt the step opened, which blocks the page until answered; `held`: an address the page tried to leave for, which is not allowed. */
import type { LiveStep } from "@cortex/shared";

export type BrowserPage = { url: string; title: string; newTab?: string; dialog?: string; held?: string };

/** What the agent is told when a page was held from leaving for a site that is not allowed. */
export const heldNote = (url: string) => `The page tried to go to ${url}, a site that is not allowed. To go there, open that address, which asks the user.`;

/** An element as the page describes it, from the last snapshot. */
export type PageElement = { role: string; name: string };

/** A step the agent takes on the page, beyond a click, typing or a key. */
export type AgentStep =
  | { kind: "select"; target: string; option: string }
  | { kind: "check"; target: string; on: boolean }
  | { kind: "hover"; target: string }
  | { kind: "scroll"; direction: "up" | "down" }
  | { kind: "wait"; text: string }
  | { kind: "dialog"; accept: boolean; text?: string }
  | { kind: "tab"; id: string }
  /** The tab in front when `id` is left out. */
  | { kind: "close"; id?: string };

export type BrowserTab = { id: string; title: string; url: string; active: boolean };

/** A step the user takes from the live view: toolbar, tabs, typed text, and the page size while they have control. */
export type UserStep = LiveStep | { kind: "reset" };

export interface Browser {
  /** Opens the address in the task's session, in the tab in front or a new one; the address is checked first, like every page the session lands on. */
  open(session: string, url: string, signal: AbortSignal, newTab?: boolean): Promise<BrowserPage>;
  /** The page's accessibility tree, with @eN references to act on. */
  snapshot(session: string, signal: AbortSignal): Promise<{ page: BrowserPage; text: string }>;
  /** What a reference stands for on the page last read; null when that page had none such. */
  element(session: string, target: string): PageElement | null;
  /** Whether the session has a browser open. */
  isOpen(session: string): Promise<boolean>;
  click(session: string, target: string, signal: AbortSignal): Promise<BrowserPage>;
  fill(session: string, target: string, text: string, signal: AbortSignal): Promise<BrowserPage>;
  press(session: string, key: string, signal: AbortSignal): Promise<BrowserPage>;
  back(session: string, signal: AbortSignal): Promise<BrowserPage>;
  step(session: string, step: AgentStep, signal: AbortSignal): Promise<BrowserPage>;
  tabs(session: string, signal: AbortSignal): Promise<BrowserTab[]>;
  /** Saves what the page shows now as a PNG at `file` on core's disk. */
  screenshot(session: string, file: string, signal: AbortSignal): Promise<void>;
  /** Runs a script in the page: its result as JSON, or the JavaScript token of a value JSON cannot hold. */
  eval(session: string, script: string, signal: AbortSignal): Promise<string>;
  /** Sets a file input to a file on core's disk. */
  upload(session: string, target: string, file: string, signal: AbortSignal): Promise<BrowserPage>;
  /** Clicks what starts a download and saves it at `file` on core's disk; `name` is the server's name for it, when it gives one. */
  download(session: string, target: string, file: string, signal: AbortSignal): Promise<{ name: string | null }>;
  /** The live view's WebSocket address on core's loopback, or null when the session has no browser open. */
  live(session: string): Promise<string | null>;
  /** A step the user takes in the live view. It is not gated; opening checks the address like `open`. */
  user(session: string, step: UserStep, signal: AbortSignal): Promise<void>;
  /** The page the session was last seen on, kept after it closes until core restarts. */
  lastPage(session: string): BrowserPage | null;
  close(session: string): Promise<void>;
}
