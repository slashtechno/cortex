// The browser's only way out: a forward proxy on loopback that checks every request's host and connects to the checked address itself.
import { createServer, request, type IncomingHttpHeaders } from "node:http";
import { connect, type Socket } from "node:net";

/** The address to connect to for a host and port; throws to refuse. */
export type PickAddress = (host: string, port: number) => Promise<string>;

export type EgressProxy = { port: number; close(): Promise<void> };

const REFUSED = "Cortex refused this address: the browser may not reach private or local addresses.";
const PROXY_HEADERS = ["proxy-connection", "proxy-authorization"];

/** host:port from a CONNECT target, with IPv6 brackets removed. */
function splitTarget(target: string): { host: string; port: number } | null {
  const m = /^\[?([^\]]+?)\]?:(\d{1,5})$/.exec(target);
  return m ? { host: m[1]!, port: Number(m[2]) } : null;
}

export function startEgressProxy(pick: PickAddress): Promise<EgressProxy> {
  // Plain http: absolute-URI requests, one per upstream connection.
  const server = createServer(async (req, res) => {
    const url = URL.canParse(req.url ?? "") ? new URL(req.url!) : null;
    if (!url || url.protocol !== "http:") {
      res.writeHead(400, { "content-type": "text/plain" }).end("Only proxy requests for http addresses are accepted.");
      return;
    }
    const port = Number(url.port || 80);
    let ip: string;
    try {
      ip = await pick(url.hostname, port);
    } catch {
      res.writeHead(403, { "content-type": "text/plain" }).end(REFUSED);
      return;
    }
    const headers: IncomingHttpHeaders = { ...req.headers, host: url.host, connection: "close" };
    for (const h of PROXY_HEADERS) delete headers[h];
    const up = request({ host: ip, port, method: req.method, path: `${url.pathname}${url.search}`, headers, setHost: false }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on("error", () => (res.headersSent ? res.destroy() : res.writeHead(502, { "content-type": "text/plain" }).end("The site did not answer.")));
    req.pipe(up);
  });

  // https and wss: a tunnel to the checked address.
  server.on("connect", async (req, client: Socket, head: Buffer) => {
    client.on("error", () => {});
    const t = splitTarget(req.url ?? "");
    let ip: string | null = null;
    if (t) ip = await pick(t.host, t.port).catch(() => null);
    if (!t || !ip) {
      client.end(`HTTP/1.1 403 Forbidden\r\ncontent-type: text/plain\r\n\r\n${REFUSED}`);
      return;
    }
    const up = connect(t.port, ip, () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) up.write(head);
      up.pipe(client);
      client.pipe(up);
    });
    up.on("error", () => client.destroy());
    client.on("close", () => up.destroy());
  });

  // Plain ws through the proxy is not tunneled; wss is, through CONNECT.
  server.on("upgrade", (_req, socket: Socket) => socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"));

  return new Promise((ok, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as { port: number }).port;
      ok({ port, close: () => new Promise((done) => server.close(() => done())) });
    });
  });
}
