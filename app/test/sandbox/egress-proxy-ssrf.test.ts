// egressProxy SSRF hardening on an ephemeral port, no container. Only the allowlisted pass-through test needs the network.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { connect } from "node:net";
import type { EventEmitter } from "node:events";
import { startEgressProxy } from "../../src/sandbox/egressProxy.ts";

let server: ReturnType<typeof startEgressProxy>;
let port: number;

beforeAll(async () => {
  server = startEgressProxy(0);
  // Cast through EventEmitter: the @types/node resolved in this environment doesn't surface
  // net.Server's inherited EventEmitter methods (see sandbox/manager.ts's identical cast) — a real,
  // always-present API at runtime regardless of what local type resolution claims.
  await new Promise<void>((resolve) => (server as unknown as EventEmitter).on("listening", resolve));
  const address = server.address();
  port = typeof address === "object" && address ? address.port : 0;
});

afterAll(() => {
  server.close();
});

test("blocks a literal cloud-metadata IP outright", async () => {
  // Absolute-form request-target on the wire, matching what a real client configured with
  // http_proxy actually sends — fetch() can't construct this directly since it always resolves
  // its URL against the connection target (the proxy), not the relayed-to destination.
  const result = await rawProxyRequest(
    port,
    "GET http://169.254.169.254/latest/meta-data/ HTTP/1.1\r\nHost: 169.254.169.254\r\n\r\n"
  );
  expect(result).toContain("403");
});

test("blocks a hostname that resolves to loopback (RFC1918/internal-range check)", async () => {
  const result = await rawProxyRequest(port, "GET http://localhost/ HTTP/1.1\r\nHost: localhost\r\n\r\n");
  expect(result).toContain("403");
});

test("rejects a non-absolute-form request-target with 400", async () => {
  const result = await rawProxyRequest(port, "GET /some/path HTTP/1.1\r\nHost: example.com\r\n\r\n");
  expect(result).toContain("400");
});

test("rejects a malformed CONNECT target with 400", async () => {
  const result = await rawProxyRequest(port, "CONNECT not-a-valid-target HTTP/1.1\r\n\r\n");
  expect(result).toContain("400");
});

test("rejects a CONNECT target resolving to an internal address with 403", async () => {
  const result = await rawProxyRequest(port, "CONNECT localhost:443 HTTP/1.1\r\n\r\n");
  expect(result).toContain("403");
});

test(
  "an allowlisted host's plain-HTTP request relays straight through",
  async () => {
    const result = await rawProxyRequest(
      port,
      "GET http://registry.npmjs.org/lodash HTTP/1.1\r\nHost: registry.npmjs.org\r\nConnection: close\r\n\r\n"
    );
    // Any upstream status proves the relay worked; the proxy's own rejections are 403/400. Only the status line is checked.
    const statusLine = result.split("\r\n")[0] ?? "";
    expect(statusLine).toMatch(/^HTTP\/1\.1 [1-5]\d\d/);
    expect(statusLine).not.toMatch(/^HTTP\/1\.1 (403|400)/);
  },
  30_000
);

test(
  "an allowlisted host's CONNECT tunnels straight through",
  async () => {
    const result = await rawProxyRequest(port, "CONNECT github.com:443 HTTP/1.1\r\n\r\n", 2_000);
    expect(result).toContain("200 Connection Established");
  },
  30_000
);

function rawProxyRequest(targetPort: number, raw: string, timeoutMs = 3_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(targetPort, "localhost", () => socket.write(raw));
    let data = "";
    socket.on("data", (chunk) => (data += chunk.toString()));
    socket.on("close", () => resolve(data));
    socket.on("error", reject);
    setTimeout(() => {
      socket.destroy();
      resolve(data);
    }, timeoutMs);
  });
}
