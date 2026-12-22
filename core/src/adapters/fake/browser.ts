// A browser stand-in for tests: pages from a map, with each call recorded; a session with a page open has a live address.
import type { Browser, BrowserPage } from "../../ports/browser.ts";

export type FakeBrowser = Browser & { calls: string[] };

export const fakeLiveUrl = (session: string) => `ws://live.test/${session}`;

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
    element: (session, target) => {
      const m = new RegExp(`- (\\w+) "([^"]*)" \\[ref=${target.replace("@", "")}\\]`).exec(pages[at.get(session) ?? ""] ?? "");
      return m ? { role: m[1]!, name: m[2]! } : null;
    },
    isOpen: async (session) => at.has(session),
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
    async step(session, step) {
      calls.push(`${session} ${JSON.stringify(step)}`);
      return page(session);
    },
    async tabs(session) {
      return at.has(session) ? [{ id: "t1", ...page(session), active: true }] : [];
    },
    /** Writes the page's address as the image's bytes. */
    async screenshot(session, file) {
      calls.push(`${session} screenshot`);
      await Bun.write(file, page(session).url);
    },
    async eval(session, script) {
      calls.push(`${session} eval ${script}`);
      return JSON.stringify(pages[at.get(session) ?? ""] ?? null);
    },
    async upload(session, target, file) {
      calls.push(`${session} upload ${target} ${await Bun.file(file).text()}`);
      return page(session);
    },
    /** Saves the page's text as the file, named after the target. */
    async download(session, target, file) {
      calls.push(`${session} download ${target}`);
      await Bun.write(file, pages[at.get(session) ?? ""] ?? "");
      return { name: `${target.replace("@", "")}.txt` };
    },
    async live(session) {
      return at.has(session) ? fakeLiveUrl(session) : null;
    },
    async user(session, step) {
      calls.push(`${session} user ${JSON.stringify(step)}`);
      if (step.kind === "open") {
        if (pages[step.url] === undefined) throw new Error(`${step.url} is not reachable`);
        at.set(session, step.url);
      }
    },
    lastPage: (session) => (at.has(session) ? page(session) : null),
    async close(session) {
      calls.push(`${session} close`);
      at.delete(session);
    },
  };
}
