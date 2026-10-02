import { afterAll, expect, spyOn, test } from "bun:test";
import * as ssrfGuard from "../../src/net/ssrfGuard.ts";
import { safeFetch } from "../../src/net/safeFetch.ts";
import { withLocalServer, withRedirect } from "../helpers/localServers.ts";

// The guard rejects these hosts; every other host resolves to loopback so local servers are reachable.
const BLOCKED_HOST = "blocked.internal.test";
const BLOCKED_HOSTS = new Set([BLOCKED_HOST, "other.test"]);
const resolveSpy = spyOn(ssrfGuard, "resolvePublicAddress").mockImplementation(async (host: string) =>
  BLOCKED_HOSTS.has(host) ? null : { address: "127.0.0.1", family: 4 }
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

test("re-validates a redirect target, not just the starting host", () =>
  withRedirect(`http://${BLOCKED_HOST}/evil`, async (url) => {
    const result = await safeFetch(url);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/internal\/private address/);
  }));

test("follows a redirect to a benign target and returns its response", () =>
  withLocalServer(() => new Response("target-reached"), (target) =>
    withRedirect(`http://localhost:${target.port}/`, async (url) => {
      const result = await safeFetch(url);
      expect(result.ok).toBe(true);
      expect(result.body).toBe("target-reached");
    })
  ));

test("drops Authorization and Cookie when a redirect crosses to a different host", () =>
  withLocalServer(
    (req) => Response.json({ auth: req.headers.get("authorization"), cookie: req.headers.get("cookie") }),
    // "127.0.0.1" and "localhost" are different host strings on the same machine.
    (target) =>
      withRedirect(`http://127.0.0.1:${target.port}/`, async (url) => {
        const result = await safeFetch(url, {
          headers: { Authorization: "Bearer secret-token", Cookie: "session=abc", "X-Keep-Me": "yes" },
        });
        expect(result.ok).toBe(true);
        const received = JSON.parse(result.body!);
        expect(received.auth).toBeNull();
        expect(received.cookie).toBeNull();
      })
  ));

test("keeps headers across a redirect that stays on the same host", async () => {
  let secondHopAuth = null as string | null;
  await withLocalServer(
    (req) => {
      if (new URL(req.url).pathname === "/start") return new Response(null, { status: 302, headers: { Location: "/end" } });
      secondHopAuth = req.headers.get("authorization");
      return new Response("ok");
    },
    async (server) => {
      const result = await safeFetch(`http://localhost:${server.port}/start`, { headers: { Authorization: "Bearer keep-me" } });
      expect(result.ok).toBe(true);
    }
  );
  expect(secondHopAuth).toBe("Bearer keep-me");
});

test("onRedirectHop is called for a redirect target but never for the starting URL", () =>
  withLocalServer(() => new Response("reached"), (target) =>
    withRedirect(`http://localhost:${target.port}/`, async (url) => {
      const seenHops: string[] = [];
      const result = await safeFetch(url, {
        onRedirectHop: async (hop) => {
          seenHops.push(hop.toString());
          return { allowed: true };
        },
      });
      expect(result.ok).toBe(true);
      expect(seenHops).toEqual([`http://localhost:${target.port}/`]);
    })
  ));

test("refuses a redirect its onRedirectHop callback vetoes", () =>
  withRedirect("http://localhost:1/should-not-reach", async (url) => {
    const result = await safeFetch(url, { onRedirectHop: async () => ({ allowed: false, reason: "vetoed for test" }) });
    expect(result.ok).toBe(false);
    expect(result.error).toBe("vetoed for test");
  }));

test("truncates a body larger than maxBodyBytes and reports it", () =>
  withLocalServer(() => new Response("x".repeat(1000)), async (server) => {
    const result = await safeFetch(`http://localhost:${server.port}/`, { maxBodyBytes: 100 });
    expect(result.ok).toBe(true);
    expect(result.truncated).toBe(true);
    expect(result.body?.length).toBe(100);
  }));
