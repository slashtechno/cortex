// Replaces globalThis.fetch for URLs a test names; every other URL goes to the real fetch.
import { afterEach } from "bun:test";

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>;
export type FetchRoute = [match: string | RegExp | ((url: string) => boolean), handler: Handler];

// Call once at the top of a test file. The returned function installs routes; fetch is restored after each test.
export function useFetchStub() {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
  return (routes: FetchRoute[]) => {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      for (const [match, handler] of routes) {
        const hit = typeof match === "string" ? url.includes(match) : match instanceof RegExp ? match.test(url) : match(url);
        if (hit) return handler(url, init);
      }
      return realFetch(input, init);
    }) as typeof fetch;
  };
}
