// Real sockets: the proxy, a fake upstream, and a raw client. DNS and the classifier are spied.
import { afterAll, beforeAll, beforeEach, expect, spyOn, test } from "bun:test";
import type { EventEmitter } from "node:events";
import { connect, createServer, type Server, type Socket } from "node:net";
import * as ssrfGuard from "../../src/net/ssrfGuard.ts";
import * as tiers from "../../src/permissions/tiers.ts";
import { forceConnectionClose } from "../../src/sandbox/proxyHttp.ts";
import { startEgressProxy } from "../../src/sandbox/egressProxy.ts";

let resolveDelayMs = 0;
const resolveSpy = spyOn(ssrfGuard, "resolvePublicAddress").mockImplementation(async (host: string) => {
  await new Promise((r) => setTimeout(r, resolveDelayMs));
  return host === "upstream.test" ? { address: "127.0.0.1", family: 4 } : null;
});
const classified: { destination: string; payload: unknown }[] = [];
const classifySpy = spyOn(tiers, "classifyEgress").mockImplementation(async (destination: string, payload: unknown) => {
  classified.push({ destination, payload });
  return { flagged: payload === "exfil", reason: "flagged by test" };
});

let proxy: Server;
let proxyPort: number;
let upstream: Server;
let upstreamPort: number;
let upstreamSockets: Socket[] = [];
let upstreamData: Buffer[] = [];

beforeAll(async () => {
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
  classified.length = 0;
  upstreamData = [];
  for (const s of upstreamSockets) s.destroy();
  upstreamSockets = [];
});

afterAll(() => {
  resolveSpy.mockRestore();
  classifySpy.mockRestore();
  proxy.close();
  upstream.close();
});

function post(path: string, body: string, extra = "") {
  return (
    `POST http://upstream.test:${upstreamPort}${path} HTTP/1.1\r\nHost: upstream.test\r\n` +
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

test("a second request on the same socket never reaches the upstream unclassified", async () => {
  const reply = await exchange([post("/a", "hello"), post("/b", "exfil")]);
  expect(reply).toContain("200 OK");
  expect(requestCount()).toBe(1);
  expect(classified.map((c) => c.payload)).toEqual(["hello"]);
  expect(upstreamText()).toContain("Connection: close");
  expect(upstreamText()).not.toContain("keep-alive");
});

test("a pipelined second request in the same write is dropped", async () => {
  await exchange([post("/a", "hello") + post("/b", "exfil")]);
  expect(requestCount()).toBe(1);
  expect(classified).toHaveLength(1);
});

test("a flagged body is blocked and never reaches the upstream", async () => {
  const reply = await exchange([post("/a", "exfil")]);
  expect(reply).toContain("403");
  expect(upstreamData).toHaveLength(0);
});

test("the full body is relayed, not a truncated copy", async () => {
  const body = "x".repeat(60_000);
  await exchange([post("/big", body)], 500);
  expect(upstreamText()).toContain(body);
});

test("body bytes that arrive while the destination is still being resolved are not lost", async () => {
  resolveDelayMs = 150;
  const body = "z".repeat(5_000);
  const head = post("/slow", body).slice(0, post("/slow", body).indexOf("\r\n\r\n") + 4);
  await exchange([head, body], 30, 600);
  expect(upstreamText()).toContain(body);
  expect(classified.map((c) => c.payload)).toEqual([body]);
});

test("a body past the inspection limit is refused, not relayed", async () => {
  const reply = await exchange([post("/huge", "y".repeat(70_000))], 500);
  expect(reply).toContain("413");
  expect(upstreamData).toHaveLength(0);
});

test("a chunked body to a non-allowlisted host is refused", async () => {
  const reply = await exchange([
    `POST http://upstream.test:${upstreamPort}/c HTTP/1.1\r\nHost: upstream.test\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n0\r\n\r\n`,
  ]);
  expect(reply).toContain("411");
  expect(upstreamData).toHaveLength(0);
});

test("forceConnectionClose replaces Connection and Proxy-Connection headers", () => {
  const out = forceConnectionClose(
    Buffer.from("GET http://a/ HTTP/1.1\r\nHost: a\r\nConnection: keep-alive\r\nProxy-Connection: keep-alive\r\nX-Other: 1")
  ).toString();
  expect(out).toBe("GET http://a/ HTTP/1.1\r\nHost: a\r\nX-Other: 1\r\nConnection: close\r\n\r\n");
});
