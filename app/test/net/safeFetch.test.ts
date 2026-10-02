import { afterAll, expect, spyOn, test } from "bun:test";
import * as ssrfGuard from "../../src/net/ssrfGuard.ts";
import { safeFetch } from "../../src/net/safeFetch.ts";

const resolveSpy = spyOn(ssrfGuard, "resolvePublicAddress").mockImplementation(async (host: string) =>
  host === "pinned.test" ? { address: "127.0.0.1", family: 4 } : null
);
afterAll(() => resolveSpy.mockRestore());

test("connects to the vetted IP and keeps the original Host header", async () => {
  const seen: { host: string | null } = { host: null };
  const server = Bun.serve({
    port: 0,
    fetch(req) {
      seen.host = req.headers.get("host");
      return new Response("pinned");
    },
  });
  try {
    // pinned.test does not resolve in DNS, so reaching the server proves the connection used the IP.
    const result = await safeFetch(`http://pinned.test:${server.port}/`, { headers: { Host: "evil.example" } });
    expect(result.body).toBe("pinned");
    expect(seen.host).toBe(`pinned.test:${server.port}`);
  } finally {
    server.stop();
  }
});

test("refuses a host the guard rejects without connecting", async () => {
  const result = await safeFetch("http://other.test/");
  expect(result.ok).toBe(false);
  expect(result.error).toMatch(/internal\/private address/);
});
