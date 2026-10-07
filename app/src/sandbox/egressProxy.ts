// The sandbox's only route to the network. Runs in `app`, listening on a port reachable only from
// cortex-sandbox-net (manager.ts); exec containers get http_proxy/https_proxy pointed here
// (execRpc/client.ts).
//
// Raw node:net, not node:http or Bun.serve: Bun never invokes a server-side CONNECT handler
// (oven-sh/bun#18583, #16372), and HTTPS egress is entirely CONNECT.
//
// Only allowlisted hosts, or a host the user allowed for the calling session, are reachable; a CONNECT or
// plain HTTP request to any other host is denied at once and, when the caller is known, raised to the
// user as a request in that session (egressRequests.ts). Every destination is resolved once; the
// connection goes to that vetted IP.
import { createServer, connect as tcpConnect, type Socket } from "node:net";
import { resolvePublicAddress } from "../net/ssrfGuard.ts";
import { currentAllowlist, isAllowlisted, normalizeHost, recordDenial } from "./egressPolicy.ts";
import { sessionFromProxyAuth } from "./egressIdentity.ts";
import { requestEgress, sessionAllows } from "./egressRequests.ts";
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

// Whether `host` may be reached; when it may not, notes the denial and, for a known caller, raises the request.
async function allowedOrDeny(sessionId: string | null, host: string, port: number, kind: "connect" | "http") {
  if (isAllowlisted(host, await currentAllowlist()) || (sessionId && sessionAllows(sessionId, host))) return null;
  recordDenial(host, port, kind, "not on the sandbox egress allowlist");
  if (!sessionId) return "Blocked: this host is not on the sandbox egress allowlist";
  if (requestEgress(sessionId, host, port) === "declined") {
    return `Blocked: the user declined access to ${host}. Do not retry it in this run; ask them in chat if you still need it.`;
  }
  return `Blocked: ${host} is not on the sandbox egress allowlist. The user has been asked to allow it; try again after they answer.`;
}

async function handleConnect(socket: Socket, header: Buffer, target: string, leftover: Buffer) {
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
  const denied = await allowedOrDeny(sessionFromProxyAuth(header), host, port, "connect");
  if (denied) return writeStatus(socket, 403, "Forbidden", denied);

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

  const denied = await allowedOrDeny(sessionFromProxyAuth(header), host, port, "http");
  if (denied) return writeStatus(socket, 403, "Forbidden", denied);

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
        await handleConnect(socket, parsed.header, requestTarget, parsed.leftover);
      } else {
        await handlePlainHttp(socket, parsed.header, parsed.leftover, requestTarget);
      }
    })().catch(() => socket.destroy());
  });
  server.listen(port);
  return server;
}
