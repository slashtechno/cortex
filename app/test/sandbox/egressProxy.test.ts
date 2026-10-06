// Real sockets: the proxy, a fake upstream, and a raw client. DNS is spied; upstream.test is on the allowlist, blocked.test is not.
import { afterAll, beforeAll, beforeEach, expect, spyOn, test } from "bun:test";
import type { EventEmitter } from "node:events";
import { connect, createServer, type Server, type Socket } from "node:net";
import * as ssrfGuard from "../../src/net/ssrfGuard.ts";
import { forceConnectionClose } from "../../src/sandbox/proxyHttp.ts";
import { getRecentDenials, startEgressProxy } from "../../src/sandbox/egressProxy.ts";

const { updateConfigOverride, deleteConfigOverrideKey } = await import("../../src/config/load.ts");

let resolveDelayMs = 0;
const resolveSpy = spyOn(ssrfGuard, "resolvePublicAddress").mockImplementation(async (host: string) => {
  await new Promise((r) => setTimeout(r, resolveDelayMs));
  return host === "upstream.test" || host === "blocked.test" ? { address: "127.0.0.1", family: 4 } : null;
});

let proxy: Server;
let proxyPort: number;
let upstream: Server;
let upstreamPort: number;
let upstreamSockets: Socket[] = [];
let upstreamData: Buffer[] = [];

beforeAll(async () => {
  await updateConfigOverride({ sandbox: { egress_allowlist: ["upstream.test"] } });
  upstream = createServer((sock) => {
    upstreamSockets.push(sock);
    sock.on("data", (chunk: Buffer) => {
      upstreamData.push(chunk);
      // Answers once and, like a non-compliant server, keeps the connection open.
      sock.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: keep-alive\r\n\r\nok");
    });
  }).listen(0);
  await new Promise((r) => (upstream as unknown as EventEmitter).on("listening", r));
  upstreamPort = (upstream.address() as { port: number }).port;

  proxy = startEgressProxy(0);
  await new Promise((r) => (proxy as unknown as EventEmitter).on("listening", r));
  proxyPort = (proxy.address() as { port: number }).port;
});

beforeEach(() => {
  resolveDelayMs = 0;
  upstreamData = [];
  for (const s of upstreamSockets) s.destroy();
  upstreamSockets = [];
});

afterAll(async () => {
  resolveSpy.mockRestore();
  await deleteConfigOverrideKey("sandbox", "egress_allowlist");
  proxy.close();
  upstream.close();
});

function post(path: string, body: string, extra = "", host = "upstream.test") {
  return (
    `POST http://${host}:${upstreamPort}${path} HTTP/1.1\r\nHost: ${host}\r\n` +
    `Connection: keep-alive\r\nContent-Length: ${Buffer.byteLength(body)}\r\n${extra}\r\n${body}`
  );
}

function exchange(raw: string[], waitMs = 300, finalMs = 300): Promise<string> {
  return new Promise((resolve) => {
    const sock = connect(proxyPort, "127.0.0.1");
    let data = "";
    sock.on("data", (c) => (data += c));
    sock.on("close", () => resolve(data));
    sock.on("error", () => resolve(data));
    sock.on("connect", async () => {
      for (const part of raw) {
        sock.write(part);
        await new Promise((r) => setTimeout(r, waitMs));
      }
      setTimeout(() => {
        sock.destroy();
        resolve(data);
      }, finalMs);
    });
  });
}

const upstreamText = () => Buffer.concat(upstreamData).toString("latin1");
const requestCount = () => (upstreamText().match(/^POST /gm) ?? []).length;

test("an allowlisted request is relayed with Connection: close in place of the client's keep-alive", async () => {
  const reply = await exchange([post("/a", "hello")]);
  expect(reply).toContain("200 OK");
  const relayedHeader = upstreamText().split("\r\n\r\n")[0]!;
  expect(relayedHeader).toContain("Connection: close");
  expect(relayedHeader).not.toContain("keep-alive");
});

test("the full body is relayed, not a truncated copy", async () => {
  const body = "x".repeat(200_000);
  await exchange([post("/big", body)], 500);
  expect(upstreamText()).toContain(body);
});

test("body bytes that arrive while the destination is still being resolved are not lost", async () => {
  resolveDelayMs = 150;
  const body = "z".repeat(5_000);
  const head = post("/slow", body).slice(0, post("/slow", body).indexOf("\r\n\r\n") + 4);
  await exchange([head, body], 30, 600);
  expect(upstreamText()).toContain(body);
});

test("plain HTTP to a host that is not allowlisted is refused and never reaches the upstream", async () => {
  const reply = await exchange([post("/a", "anything", "", "blocked.test")]);
  expect(reply).toContain("403");
  expect(upstreamData).toHaveLength(0);
  expect(getRecentDenials()[0]).toMatchObject({ host: "blocked.test", kind: "http", reason: "not on the sandbox egress allowlist" });
});

test("forceConnectionClose replaces Connection and Proxy-Connection headers", () => {
  const out = forceConnectionClose(
    Buffer.from("GET http://a/ HTTP/1.1\r\nHost: a\r\nConnection: keep-alive\r\nProxy-Connection: keep-alive\r\nX-Other: 1")
  ).toString();
  expect(out).toBe("GET http://a/ HTTP/1.1\r\nHost: a\r\nX-Other: 1\r\nConnection: close\r\n\r\n");
});
