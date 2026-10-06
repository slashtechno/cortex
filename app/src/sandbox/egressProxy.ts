// The sandbox's only route to the network. Runs in `app`, listening on a port reachable only from
// cortex-sandbox-net (manager.ts); exec containers get http_proxy/https_proxy pointed here
// (execRpc/client.ts).
//
// Raw node:net, not node:http or Bun.serve: Bun never invokes a server-side CONNECT handler
// (oven-sh/bun#18583, #16372), and HTTPS egress is entirely CONNECT.
//
// Only allowlisted hosts are reachable: a CONNECT or a plain HTTP request to any other host is denied.
// Every destination is resolved once; the connection goes to that vetted IP.
import { createServer, connect as tcpConnect, type Socket } from "node:net";
import { resolvePublicAddress } from "../net/ssrfGuard.ts";
import { currentAllowlist, isAllowlisted, normalizeHost, recordDenial } from "./egressPolicy.ts";
import { forceConnectionClose, readHeaderBlock, writeStatus } from "./proxyHttp.ts";

export { EGRESS_PROXY_PORT, getRecentDenials } from "./egressPolicy.ts";
export type { EgressDenial } from "./egressPolicy.ts";

function pipeTo(socket: Socket, address: string, port: number, onConnect: (upstream: Socket) => void) {
  const upstream = tcpConnect(port, address, () => {
    onConnect(upstream);
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
}

async function handleConnect(socket: Socket, target: string, leftover: Buffer) {
  // CONNECT targets must be a bare host:port; anything looser is a parser-differential risk.
  const match = /^([a-zA-Z0-9.-]+):(\d+)$/.exec(target);
  if (!match) return writeStatus(socket, 400, "Bad Request");

  const host = normalizeHost(match[1]);
  const port = Number(match[2]);

  const resolved = await resolvePublicAddress(host);
  if (!resolved) {
    recordDenial(host, port, "connect", "resolves to an internal address");
    return writeStatus(socket, 403, "Forbidden");
  }
  if (!isAllowlisted(host, await currentAllowlist())) {
    recordDenial(host, port, "connect", "not on the sandbox egress allowlist");
    return writeStatus(socket, 403, "Forbidden");
  }

  pipeTo(socket, resolved.address, port, (upstream) => {
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (leftover.length) upstream.write(leftover);
  });
}

async function handlePlainHttp(socket: Socket, header: Buffer, leftover: Buffer, requestTarget: string) {
  // Absolute-form only: the Host header can name a different host than the one being routed to.
  if (!/^https?:\/\//i.test(requestTarget)) {
    return writeStatus(socket, 400, "Bad Request", "Proxy requires an absolute-form request target");
  }
  let url: URL;
  try {
    url = new URL(requestTarget);
  } catch {
    return writeStatus(socket, 400, "Bad Request");
  }
  const host = normalizeHost(url.hostname);
  const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;

  const resolved = await resolvePublicAddress(host);
  if (!resolved) {
    recordDenial(host, port, "http", "resolves to an internal address");
    return writeStatus(socket, 403, "Forbidden", "Blocked: destination resolves to an internal address");
  }

  if (!isAllowlisted(host, await currentAllowlist())) {
    recordDenial(host, port, "http", "not on the sandbox egress allowlist");
    return writeStatus(socket, 403, "Forbidden", "Blocked: this host is not on the sandbox egress allowlist");
  }

  const relayHeader = forceConnectionClose(header);
  pipeTo(socket, resolved.address, port, (upstream) => upstream.write(Buffer.concat([relayHeader, leftover])));
}

export function startEgressProxy(port: number) {
  const server = createServer((socket) => {
    (async () => {
      const parsed = await readHeaderBlock(socket);
      if (!parsed) return;
      const requestLine = parsed.header.toString("latin1").split("\r\n")[0] ?? "";
      const [method, requestTarget] = requestLine.split(" ");
      if (!method || !requestTarget) return writeStatus(socket, 400, "Bad Request");

      if (method.toUpperCase() === "CONNECT") {
        await handleConnect(socket, requestTarget, parsed.leftover);
      } else {
        await handlePlainHttp(socket, parsed.header, parsed.leftover, requestTarget);
      }
    })().catch(() => socket.destroy());
  });
  server.listen(port);
  return server;
}
