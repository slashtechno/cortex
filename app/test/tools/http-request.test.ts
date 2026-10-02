// ssrfGuard is spied so a local server is reachable and one sentinel host is blocked; classifyEgress is spied so
// the redirect test stays offline. Both spies are restored in afterAll.
import { expect, test, spyOn, afterAll } from "bun:test";
import * as ssrfGuard from "../../src/net/ssrfGuard.ts";

const BLOCKED_HOST = "blocked.internal.test";
const resolveSpy = spyOn(ssrfGuard, "resolvePublicAddress").mockImplementation(async (host: string) =>
  host === BLOCKED_HOST ? null : { address: "127.0.0.1", family: 4 }
);
const blockedSpy = spyOn(ssrfGuard, "resolvesToBlockedAddress").mockImplementation(
  async (host: string) => host === BLOCKED_HOST
);

afterAll(() => {
  resolveSpy.mockRestore();
  blockedSpy.mockRestore();
});

const tiers = await import("../../src/permissions/tiers.ts");

let lastClassifyCall: { destination: string; payload: string } | null = null;
const classifyEgressSpy = spyOn(tiers, "classifyEgress").mockImplementation(
  async (destination: string, payload: string) => {
    lastClassifyCall = { destination, payload };
    return { flagged: false, reason: "" };
  }
);

afterAll(() => {
  classifyEgressSpy.mockRestore();
});

const { httpRequestTool } = await import("../../src/tools/httpRequest.ts");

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
    expect(lastClassifyCall!.destination).toBe(`http://localhost:${target.port}/landed`);
  } finally {
    redirector.stop();
    target.stop();
  }
});
