// The way out for the browser and for guarded fetches: a forward proxy on loopback that checks every request's host and connects to the checked address itself.
import { createServer, request, type IncomingHttpHeaders } from "node:http";
import { connect, type Socket } from "node:net";

const CONNECT_MS = 5000;

/** A socket to the first of the checked addresses that answers. */
async function dial(ips: string[], port: number): Promise<Socket> {
  for (const ip of ips) {
    const s = await new Promise<Socket | null>((ok) => {
      const s = connect({ host: ip, port, timeout: CONNECT_MS });
      s.once("connect", () => (s.setTimeout(0), ok(s)));
      s.once("timeout", () => (s.destroy(), ok(null)));
      s.once("error", () => ok(null));
    });
    if (s) return s;
  }
  throw new Error("No address answered.");
}

/** The checked addresses to connect to for a host and port, tried in order; throws to refuse. */
export type PickAddress = (host: string, port: number) => Promise<string[]>;

export type EgressProxy = { port: number; close(): Promise<void> };

const REFUSED = "Cortex refused this address: it does not resolve, or it is internal to Cortex or a cloud provider.";
const PROXY_HEADERS = ["proxy-connection", "proxy-authorization"];

/** host:port from a CONNECT target, parsed as an address: an IPv6 host must be bracketed, and its brackets are removed. */
function splitTarget(target: string): { host: string; port: number } | null {
  const u = URL.canParse(`http://${target}`) ? new URL(`http://${target}`) : null;
  // A target is only host and port; the parser would also take a path or user name, and it drops http's default port.
  if (!u || u.username || u.password || u.pathname !== "/" || u.search || u.hash || target.endsWith("/")) return null;
  const port = u.port || (target.endsWith(":80") ? "80" : "");
  if (!port) return null;
  return { host: u.hostname.startsWith("[") ? u.hostname.slice(1, -1) : u.hostname, port: Number(port) };
}

export function startEgressProxy(pick: PickAddress): Promise<EgressProxy> {
  // Plain http: absolute-URI requests, one per upstream connection.
  const server = createServer(async (req, res) => {
    const url = URL.canParse(req.url ?? "") ? new URL(req.url!) : null;
    if (url?.protocol !== "http:") {
      res.writeHead(400, { "content-type": "text/plain" }).end("Only proxy requests for http addresses are accepted.");
      return;
    }
    const port = Number(url.port || 80);
    let ips: string[];
    try {
      ips = await pick(url.hostname, port);
    } catch {
      res.writeHead(403, { "content-type": "text/plain" }).end(REFUSED);
      return;
    }
    const headers: IncomingHttpHeaders = { ...req.headers, host: url.host, connection: "close" };
    for (const h of PROXY_HEADERS) delete headers[h];
    let socket: Socket;
    try {
      socket = await dial(ips, port);
    } catch {
      res.writeHead(502, { "content-type": "text/plain" }).end("The site did not answer.");
      return;
    }
    const up = request({ createConnection: () => socket, method: req.method, path: `${url.pathname}${url.search}`, headers, setHost: false }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on("error", () => (res.headersSent ? res.destroy() : res.writeHead(502, { "content-type": "text/plain" }).end("The site did not answer.")));
    res.on("close", () => up.destroy());
    req.pipe(up);
  });

  // https and wss: a tunnel to the checked address.
  server.on("connect", async (req, client: Socket, head: Buffer) => {
    client.on("error", () => {});
    const t = splitTarget(req.url ?? "");
    const ips = t ? await pick(t.host, t.port).catch(() => null) : null;
    if (!t || !ips?.length) {
      client.end(`HTTP/1.1 403 Forbidden\r\ncontent-type: text/plain\r\n\r\n${REFUSED}`);
      return;
    }
    const up = await dial(ips, t.port).catch(() => null);
    if (!up) return void client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
    // The page may have given up while the addresses were tried.
    if (client.destroyed) return void up.destroy();
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length) up.write(head);
    up.pipe(client);
    client.pipe(up);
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

const shared = new WeakMap<PickAddress, Promise<string>>();

/** The proxy's address for fetches that share a `pick`, started on first use. */
export function proxyUrl(pick: PickAddress): Promise<string> {
  let url = shared.get(pick);
  if (!url) {
    url = startEgressProxy(pick).then((p) => `http://127.0.0.1:${p.port}`);
    shared.set(pick, url);
  }
  return url;
}
