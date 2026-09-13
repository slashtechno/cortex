// Not live — no model/classifier call anywhere in this file. checkPermission's egress path (which
// DOES call the live classifier for http_request, same as any other trust:"egress" tool) is
// already covered generically by permissions.test.ts; this file only tests safeFetch/execute()
// directly, below where checkPermission would ever be reached.
//
// ssrfGuard is mocked (not the real resolvesToBlockedAddress) for the "happy path" and
// redirect-following tests below — the real blocklist correctly flags EVERY local address
// (including localhost, which any Bun.serve() test server binds to) as internal, which is exactly
// right in production but means a real local test server can never reach the "successfully
// fetched" branch, or prove the redirect-TARGET gets re-validated rather than just failing at the
// starting host. The mock lets localhost through and blocks one sentinel host instead, so a
// redirect test can actually distinguish "hop 0 was fine, hop 1 (the redirect target) got
// checked and blocked" from "hop 0 itself was already blocked" — the earlier version of this kind
// of test (see this file's git history, and ics_calendar's own redirect test) used a real local
// server as the redirect SOURCE, which the real blocklist already refuses at hop 0 — passing, but
// for the wrong reason, never actually exercising the per-hop re-validation it claimed to cover.
// The real blocklist's own behavior (loopback/RFC1918/link-local genuinely blocked) is covered
// directly, unmocked, in builtin-skills-security.test.ts and egress-proxy.test.ts.
import { expect, test, mock } from "bun:test";

mock.module("../src/net/ssrfGuard.ts", () => ({
  resolvesToBlockedAddress: async (host: string) => host === "blocked.internal.test",
}));

const { httpRequestTool } = await import("../src/tools/httpRequest.ts");
const { safeFetch } = await import("../src/net/safeFetch.ts");

test("http_request is trust: egress, not sandboxed — every call gets classified", () => {
  expect(httpRequestTool.trust).toBe("egress");
});

test("http_request refuses a blocked destination", async () => {
  const result = (await httpRequestTool.execute({ url: "http://blocked.internal.test/x", method: "GET" })) as {
    error?: string;
  };
  expect(result.error).toMatch(/internal\/private address/);
});

test("http_request fetches a real local server and returns status/headers/body", async () => {
  const server = Bun.serve({
    port: 0,
    fetch(req) {
      return new Response(JSON.stringify({ hello: "world", method: req.method }), {
        status: 201,
        headers: { "X-Test": "yes", "Content-Type": "application/json" },
      });
    },
  });
  try {
    const result = (await httpRequestTool.execute({
      url: `http://localhost:${server.port}/api`,
      method: "POST",
      headers: { "X-Custom": "abc" },
      body: '{"a":1}',
    })) as { status: number; headers: Record<string, string>; body: string };
    expect(result.status).toBe(201);
    expect(result.headers["x-test"]).toBe("yes");
    expect(JSON.parse(result.body)).toEqual({ hello: "world", method: "POST" });
  } finally {
    server.stop();
  }
});

test("http_request never sends a body for GET/HEAD even if one is passed", async () => {
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const text = await req.text();
      return new Response(JSON.stringify({ receivedBody: text }));
    },
  });
  try {
    const result = (await httpRequestTool.execute({
      url: `http://localhost:${server.port}/`,
      method: "GET",
      body: "should-not-be-sent",
    })) as { body: string };
    expect(JSON.parse(result.body).receivedBody).toBe("");
  } finally {
    server.stop();
  }
});

test("safeFetch re-validates a redirect TARGET, not just the starting host", async () => {
  // The whole point of this test: the starting host (localhost) is fine under the mock, so if
  // this correctly fails, it's because the redirect hop to blocked.internal.test was itself
  // checked — not because the starting request never got a chance to run at all.
  const server = Bun.serve({
    port: 0,
    fetch() {
      return new Response(null, { status: 302, headers: { Location: "http://blocked.internal.test/evil" } });
    },
  });
  try {
    const result = await safeFetch(`http://localhost:${server.port}/`);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/internal\/private address/);
  } finally {
    server.stop();
  }
});

test("safeFetch follows a redirect to a benign target and returns its response", async () => {
  const target = Bun.serve({ port: 0, fetch: () => new Response("target-reached") });
  const redirector = Bun.serve({
    port: 0,
    fetch() {
      return new Response(null, { status: 302, headers: { Location: `http://localhost:${target.port}/` } });
    },
  });
  try {
    const result = await safeFetch(`http://localhost:${redirector.port}/`);
    expect(result.ok).toBe(true);
    expect(result.body).toBe("target-reached");
  } finally {
    redirector.stop();
    target.stop();
  }
});

test("safeFetch truncates a body larger than maxBodyBytes and reports it", async () => {
  const big = "x".repeat(1000);
  const server = Bun.serve({ port: 0, fetch: () => new Response(big) });
  try {
    const result = await safeFetch(`http://localhost:${server.port}/`, { maxBodyBytes: 100 });
    expect(result.ok).toBe(true);
    expect(result.truncated).toBe(true);
    expect(result.body?.length).toBe(100);
  } finally {
    server.stop();
  }
});
