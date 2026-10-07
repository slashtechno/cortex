// A blocked host is denied at once and raised to the user in the calling session; the answer is read from that session's log.
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import type { EventEmitter } from "node:events";
import { connect, createServer, type Server } from "node:net";
import { makeSession } from "../helpers/fixtures.ts";
import * as ssrfGuard from "../../src/net/ssrfGuard.ts";
import { startEgressProxy } from "../../src/sandbox/egressProxy.ts";
import { proxyUrlFor, sessionFromProxyAuth } from "../../src/sandbox/egressIdentity.ts";

const { updateConfigOverride, deleteConfigOverrideKey, loadConfig } = await import("../../src/config/load.ts");
const { decideEgress, sessionAllows } = await import("../../src/sandbox/egressRequests.ts");
const { getSnapshot } = await import("../../src/db/events.ts");

const resolveSpy = spyOn(ssrfGuard, "resolvePublicAddress").mockImplementation(async (host: string) =>
  host === "blocked.test" ? { address: "127.0.0.1", family: 4 } : null
);

let proxy: Server;
let proxyPort: number;
let upstream: Server;
let upstreamPort: number;

beforeAll(async () => {
  await updateConfigOverride({ sandbox: { egress_allowlist: ["somewhere-else.test"] } });
  upstream = createServer((sock) => {
    sock.on("data", () => sock.end("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok"));
  }).listen(0);
  await new Promise((r) => (upstream as unknown as EventEmitter).on("listening", r));
  upstreamPort = (upstream.address() as { port: number }).port;
  proxy = startEgressProxy(0);
  await new Promise((r) => (proxy as unknown as EventEmitter).on("listening", r));
  proxyPort = (proxy.address() as { port: number }).port;
});

afterAll(async () => {
  resolveSpy.mockRestore();
  await deleteConfigOverrideKey("sandbox", "egress_allowlist");
  proxy.close();
  upstream.close();
});

const authFor = (sessionId: string) => {
  const url = new URL(proxyUrlFor(sessionId, proxyPort));
  return `Proxy-Authorization: Basic ${Buffer.from(`${url.username}:${url.password}`).toString("base64")}\r\n`;
};

// One plain-HTTP request to blocked.test through the proxy; resolves with the whole reply.
function request(authLine = ""): Promise<string> {
  return new Promise((resolve) => {
    const sock = connect(proxyPort, "127.0.0.1");
    let data = "";
    sock.on("data", (c) => (data += c));
    sock.on("close", () => resolve(data));
    sock.on("error", () => resolve(data));
    sock.on("connect", () =>
      sock.write(`GET http://blocked.test:${upstreamPort}/ HTTP/1.1\r\nHost: blocked.test\r\n${authLine}\r\n`)
    );
  });
}

const deniedCount = (sessionId: string) =>
  getSnapshot(sessionId).filter((e) => e.payload.type === "egress.denied").length;

test("proxy credentials identify the session and a forged token does not", () => {
  const s = makeSession();
  const header = Buffer.from(`GET http://x/ HTTP/1.1\r\n${authFor(s.id)}\r\n`);
  expect(sessionFromProxyAuth(header)).toBe(s.id);
  const forged = Buffer.from(`GET http://x/ HTTP/1.1\r\nProxy-Authorization: Basic ${Buffer.from(`${s.id}:nope`).toString("base64")}\r\n\r\n`);
  expect(sessionFromProxyAuth(forged)).toBeNull();
  expect(sessionFromProxyAuth(Buffer.from("GET http://x/ HTTP/1.1\r\n\r\n"))).toBeNull();
});

test("a blocked host is denied at once and raised once in the calling session", async () => {
  const s = makeSession();
  const first = await request(authFor(s.id));
  expect(first).toContain("403");
  expect(first).toContain("asked to allow it");
  await request(authFor(s.id));
  expect(deniedCount(s.id)).toBe(1);
});

test("a caller without valid credentials is denied and raises nothing", async () => {
  const s = makeSession();
  expect(await request()).toContain("403");
  expect(await request(`Proxy-Authorization: Basic ${Buffer.from(`${s.id}:forged`).toString("base64")}\r\n`)).toContain("403");
  expect(deniedCount(s.id)).toBe(0);
});

test("allow once opens the host for that session only, from the log", async () => {
  const a = makeSession();
  const b = makeSession();
  await request(authFor(a.id));
  expect(await decideEgress(a.id, "blocked.test", "once")).toBe("ok");
  expect(sessionAllows(a.id, "blocked.test")).toBe(true);
  expect(await request(authFor(a.id))).toContain("200 OK");
  expect(await request(authFor(b.id))).toContain("403");
  expect(await decideEgress(a.id, "blocked.test", "reject")).toBe("already-decided");
});

test("allow once lapses when a run of the chat ends, and the next denial raises a fresh request", async () => {
  const { appendEvent } = await import("../../src/db/events.ts");
  const s = makeSession();
  await request(authFor(s.id));
  await decideEgress(s.id, "blocked.test", "once");
  appendEvent(s.id, { type: "session.status_changed", from: "IDLE", to: "RUNNING" });
  appendEvent(s.id, { type: "session.status_changed", from: "RUNNING", to: "WAITING_FOR_CONFIRMATION" });
  expect(sessionAllows(s.id, "blocked.test")).toBe(true); // pausing for an approval does not end the run
  appendEvent(s.id, { type: "session.status_changed", from: "WAITING_FOR_CONFIRMATION", to: "FINISHED" });
  expect(sessionAllows(s.id, "blocked.test")).toBe(false);

  expect(await request(authFor(s.id))).toContain("403");
  expect(deniedCount(s.id)).toBe(2);
  expect(await decideEgress(s.id, "blocked.test", "once")).toBe("ok");
});

test("always allow adds the host to the allowlist, for every session", async () => {
  const a = makeSession();
  const b = makeSession();
  await request(authFor(a.id));
  expect(await decideEgress(a.id, "Blocked.test", "always")).toBe("ok");
  expect((await loadConfig()).sandbox?.egress_allowlist).toContain("blocked.test");
  expect(await request(authFor(b.id))).toContain("200 OK");
});

test("reject keeps the host blocked for the run, says so, and lets the agent ask again in a later run", async () => {
  const { appendEvent } = await import("../../src/db/events.ts");
  await deleteConfigOverrideKey("sandbox", "egress_allowlist");
  await updateConfigOverride({ sandbox: { egress_allowlist: ["somewhere-else.test"] } });
  const s = makeSession();
  await request(authFor(s.id));
  expect(await decideEgress(s.id, "blocked.test", "reject")).toBe("ok");
  const declined = await request(authFor(s.id));
  expect(declined).toContain("403");
  expect(declined).toContain("declined");
  expect(deniedCount(s.id)).toBe(1);

  appendEvent(s.id, { type: "session.status_changed", from: "IDLE", to: "RUNNING" });
  appendEvent(s.id, { type: "session.status_changed", from: "RUNNING", to: "FINISHED" });
  expect(await request(authFor(s.id))).toContain("asked to allow it");
  expect(deniedCount(s.id)).toBe(2);
});

test("deciding a host that was never requested is refused", async () => {
  const s = makeSession();
  expect(await decideEgress(s.id, "never-asked.test", "always")).toBe("no-request");
  expect((await loadConfig()).sandbox?.egress_allowlist).not.toContain("never-asked.test");
});
