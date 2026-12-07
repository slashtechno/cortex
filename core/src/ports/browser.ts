// The browser port: one headless browser session per task, driven by page references from its accessibility snapshot.
export type BrowserPage = { url: string; title: string };

export interface Browser {
  /** Opens the address in the task's session; the address is checked first, like every page the session lands on. */
  open(session: string, url: string, signal: AbortSignal): Promise<BrowserPage>;
  /** The page's accessibility tree, with @eN references to act on. */
  snapshot(session: string, signal: AbortSignal): Promise<{ page: BrowserPage; text: string }>;
  click(session: string, target: string, signal: AbortSignal): Promise<BrowserPage>;
  fill(session: string, target: string, text: string, signal: AbortSignal): Promise<BrowserPage>;
  press(session: string, key: string, signal: AbortSignal): Promise<BrowserPage>;
  back(session: string, signal: AbortSignal): Promise<BrowserPage>;
  /** The visible part of the page as a PNG, for the user. */
  screenshot(session: string, signal: AbortSignal): Promise<Uint8Array>;
  close(session: string): Promise<void>;
}
