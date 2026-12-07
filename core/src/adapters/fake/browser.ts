// A browser stand-in for tests: pages from a map, with each call recorded.
import type { Browser, BrowserPage } from "../../ports/browser.ts";

export type FakeBrowser = Browser & { calls: string[] };

export function fakeBrowser(pages: Record<string, string> = {}): FakeBrowser {
  const calls: string[] = [];
  const at = new Map<string, string>();
  const page = (session: string): BrowserPage => ({ url: at.get(session) ?? "about:blank", title: at.has(session) ? `Title of ${at.get(session)}` : "" });
  return {
    calls,
    async open(session, url) {
      calls.push(`${session} open ${url}`);
      if (pages[url] === undefined) throw new Error(`${url} is not reachable`);
      at.set(session, url);
      return page(session);
    },
    async snapshot(session) {
      calls.push(`${session} snapshot`);
      return { page: page(session), text: pages[at.get(session) ?? ""] ?? "" };
    },
    async click(session, target) {
      calls.push(`${session} click ${target}`);
      return page(session);
    },
    async fill(session, target, text) {
      calls.push(`${session} fill ${target} ${text}`);
      return page(session);
    },
    async press(session, key) {
      calls.push(`${session} press ${key}`);
      return page(session);
    },
    async back(session) {
      calls.push(`${session} back`);
      return page(session);
    },
    async screenshot(session) {
      calls.push(`${session} screenshot`);
      return new TextEncoder().encode(`png of ${at.get(session) ?? "about:blank"}`);
    },
    async close(session) {
      calls.push(`${session} close`);
      at.delete(session);
    },
  };
}
