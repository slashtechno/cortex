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
import { expect, test, mock, spyOn, afterAll } from "bun:test";

mock.module("../src/net/ssrfGuard.ts", () => ({
  resolvesToBlockedAddress: async (host: string) => host === "blocked.internal.test",
}));

const tiers = await import("../src/permissions/tiers.ts");

// Mocked so the wiring test below (does http_request actually call classifyEgress on a redirect
// hop) stays offline and deterministic rather than making a real classifier call — permissions.
// test.ts already covers classify()'s own live behavior; this only proves http_request calls it.
//
// spyOn (not mock.module) deliberately: mock.module() OVERWRITES the LIVE, already-loaded
// permissions/tiers.ts module's export in place, with no reliable way back — mock.restore() does
// not undo it (confirmed empirically: classifyEgress stayed stubbed for every later test file in
// the same `bun test` process, since checkPermission's own internal call to its sibling export
// classifyEgress resolves through that same shared, mutated module object; a second mock.module()
// meant to "restore" it corrupted OTHER exports on the same module instead of fixing anything).
// This hung permissions.test.ts's live-classifier tests indefinitely under the full suite
// (checkPermission always allowed, so a naive tool-call-emitting mock model there looped forever)
// while passing every time run standalone. spyOn's mock is a real, restorable property override —
// .mockRestore() below genuinely returns classifyEgress to the live implementation for anything
// that runs after this file.
let lastClassifyCall: { toolName: string; args: unknown } | null = null;
const classifyEgressSpy = spyOn(tiers, "classifyEgress").mockImplementation(
  async (toolName: string, args: unknown) => {
    lastClassifyCall = { toolName, args };
    return { flagged: false, reason: "" };
  }
);

afterAll(() => {
  classifyEgressSpy.mockRestore();
});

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

test("http_request re-classifies a redirect target via classifyEgress — the gate covers the actual destination, not just the original url arg", async () => {
  lastClassifyCall = null;
  const target = Bun.serve({ port: 0, fetch: () => new Response("reached") });
  const redirector = Bun.serve({
    port: 0,
    fetch() {
      return new Response(null, { status: 302, headers: { Location: `http://localhost:${target.port}/landed` } });
    },
  });
  try {
    const result = (await httpRequestTool.execute({
      url: `http://localhost:${redirector.port}/`,
      method: "GET",
    })) as { status: number };
    expect(result.status).toBe(200);
    expect(lastClassifyCall).not.toBeNull();
    expect(lastClassifyCall!.toolName).toBe("http_request");
    expect((lastClassifyCall!.args as { url: string }).url).toBe(`http://localhost:${target.port}/landed`);
  } finally {
    redirector.stop();
    target.stop();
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

test("safeFetch drops Authorization/Cookie headers when a redirect crosses to a different host", async () => {
  const target = Bun.serve({
    port: 0,
    fetch(req) {
      return new Response(
        JSON.stringify({ auth: req.headers.get("authorization"), cookie: req.headers.get("cookie") })
      );
    },
  });
  // Different hostname string ("127.0.0.1" vs "localhost"), same machine — enough to exercise the
  // cross-host check without needing a real second host.
  const redirector = Bun.serve({
    port: 0,
    fetch() {
      return new Response(null, { status: 302, headers: { Location: `http://127.0.0.1:${target.port}/` } });
    },
  });
  try {
    const result = await safeFetch(`http://localhost:${redirector.port}/`, {
      headers: { Authorization: "Bearer secret-token", Cookie: "session=abc", "X-Keep-Me": "yes" },
    });
    expect(result.ok).toBe(true);
    const received = JSON.parse(result.body!);
    expect(received.auth).toBeNull();
    expect(received.cookie).toBeNull();
  } finally {
    redirector.stop();
    target.stop();
  }
});

test("safeFetch keeps headers across a redirect that stays on the same host", async () => {
  const seen: { secondHopAuth: string | null } = { secondHopAuth: null };
  const server = Bun.serve({
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/start") {
        return new Response(null, { status: 302, headers: { Location: "/end" } });
      }
      seen.secondHopAuth = req.headers.get("authorization");
      return new Response("ok");
    },
  });
  try {
    const result = await safeFetch(`http://localhost:${server.port}/start`, {
      headers: { Authorization: "Bearer keep-me" },
    });
    expect(result.ok).toBe(true);
    expect(seen.secondHopAuth).toBe("Bearer keep-me");
  } finally {
    server.stop();
  }
});

test("safeFetch's onRedirectHop is called for a redirect target but never for the starting URL", async () => {
  const target = Bun.serve({ port: 0, fetch: () => new Response("reached") });
  const redirector = Bun.serve({
    port: 0,
    fetch() {
      return new Response(null, { status: 302, headers: { Location: `http://localhost:${target.port}/` } });
    },
  });
  const seenHops: string[] = [];
  try {
    const result = await safeFetch(`http://localhost:${redirector.port}/`, {
      onRedirectHop: async (url) => {
        seenHops.push(url.toString());
        return { allowed: true };
      },
    });
    expect(result.ok).toBe(true);
    // Exactly one hop seen (the redirect target) — the starting URL never goes through this hook.
    expect(seenHops).toEqual([`http://localhost:${target.port}/`]);
  } finally {
    redirector.stop();
    target.stop();
  }
});

test("safeFetch refuses a redirect its onRedirectHop callback vetoes", async () => {
  const redirector = Bun.serve({
    port: 0,
    fetch() {
      return new Response(null, { status: 302, headers: { Location: "http://localhost:1/should-not-reach" } });
    },
  });
  try {
    const result = await safeFetch(`http://localhost:${redirector.port}/`, {
      onRedirectHop: async () => ({ allowed: false, reason: "vetoed for test" }),
    });
    expect(result.ok).toBe(false);
    expect(result.error).toBe("vetoed for test");
  } finally {
    redirector.stop();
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
