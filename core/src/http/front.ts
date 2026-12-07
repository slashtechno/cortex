// Everything core's listeners serve: the web app, /api, and each `p<port>` hostname, proxied to that port in the box without Cortex's session cookie.
// A port's hostname is `p<port>` under a name that can only point here: `localhost`, a name under the IP DNS domain (it resolves to the address written in it),
// or the owner's app URL pattern. Any other name is refused, so a foreign name resolved to this address reads nothing (DNS rebinding).
import type { Server, ServerWebSocket, WebSocketHandler } from "bun";
import { Hono } from "hono";
import { serveStatic, websocket as honoWebsocket } from "hono/bun";
import { compress } from "hono/compress";
import { proxy } from "hono/proxy";
import { CSP, DEV_CSP } from "@cortex/shared";
import { parseHost } from "../apps/index.ts";
import { underIpDns } from "../apps/hosts.ts";
import { SESSION_COOKIE } from "./auth.ts";
import { PATTERN_HOST_ROUTE } from "./index.ts";
import { normalize, type ProxyCheck, type ServerEnv } from "./peer.ts";

/** `main` is Cortex's port; `tailnet` is the Tailscale sidecar's HTTPS target (Cortex only); `tailnetApps` its plain app port (ports only). */
export type Listener = "main" | "tailnet" | "tailnetApps";

export type Route = { to: "cortex" } | { to: "port"; port: number } | { to: "pattern"; port: number } | { to: "none" };

const PORT_NAME = /^p([1-9]\d{0,4})\.(.+)$/;

/** Where a request goes by its Host header, in the order the names are matched. A `pattern` route still needs the owner's pattern to cover it. */
export function routeOf(hostHeader: string | null | undefined, listener: Listener, o: { ipDns: string; serves: (host: string) => boolean }): Route {
  if (listener === "tailnet") return { to: "cortex" };
  const host = parseHost(hostHeader)?.host;
  if (!host || !hostHeader) return { to: "none" };
  const m = PORT_NAME.exec(host);
  const port = m && Number(m[1]) <= 65535 ? Number(m[1]) : null;
  const ipName = underIpDns(host, o.ipDns);
  // A port under the IP DNS domain, by an address written as hex digits and dashes.
  if (port && ipName && /^[0-9a-f-]+\./.test(m![2]!)) return { to: "port", port };
  if (listener === "tailnetApps") return { to: "none" };
  if (port && m![2] === "localhost") return { to: "port", port };
  // Cortex is never served under the IP DNS domain.
  if (ipName) return { to: "none" };
  if (o.serves(hostHeader)) return { to: "cortex" };
  return port ? { to: "pattern", port } : { to: "none" };
}

const SESSION = new RegExp(`(^|[;,]\\s*)(__Host-)?${SESSION_COOKIE}=[^;,]*`, "g");

/** A Cookie header without Cortex's session cookie, under either name; null when nothing is left. */
export function withoutSession(cookie: string | null): string | null {
  const rest = (cookie ?? "").replace(SESSION, "").replace(/^[;,]\s*/, "");
  return rest || null;
}

const isUpgrade = (req: Request) => req.headers.get("upgrade")?.toLowerCase() === "websocket";

// Codes a peer may send in a close frame; the reserved ones (no status, abnormal, TLS) become a plain close.
const sendable = (code: number) => (code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000);

type Bridge = { up: WebSocket; early: (string | ArrayBuffer)[]; client: ServerWebSocket<unknown> | null };
type SocketData = { bridge?: Bridge };

export type FrontDeps = {
  /** The API's fetch: /api on Cortex's own names. */
  api: (req: Request, env: unknown) => Response | Promise<Response>;
  ipDns: string;
  /** Whether a Host header names Cortex (the API's host check). */
  serves: (host: string) => boolean;
  /** Whether a Host header is a port's under the owner's app URL pattern. */
  underPattern: (host: string) => boolean;
  /** The host a port is reached at: the box container, or loopback when the box runs beside core. */
  boxHost: string;
  /** The box daemon's own port, never opened. */
  boxPort: number;
  /** Peers that are the box; refused everywhere. */
  boxPeer?: ProxyCheck;
  /** Whether a port may be opened; set when the box shares core's network, where some ports are core's own. */
  portAllowed?: (port: number) => Promise<boolean>;
  /** The built web app (web/dist); null when absent. */
  webRoot: string | null;
  /** Development: Vite's address, proxied in place of the built app. */
  webDev?: string | null;
};

const text = (body: string, status: number) => new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
const NO_PORT = "No port at this address.";
const CLOSED = "Nothing answers on this port. Activity in Cortex lists the open ports.";
const NONE = (host: string) =>
  `Nothing is served at ${host}. If this is the address of Cortex itself, add it to CORTEX_HOSTS (in the .env file beside compose.yml, or the platform's environment) and restart Cortex.`;

export function createFront(o: FrontDeps) {
  const boxOrigin = (port: number) => `${o.boxHost.includes(":") ? `[${o.boxHost}]` : o.boxHost}:${port}`;

  /** Opens the upstream WebSocket first, so the client is accepted with the protocol the upstream chose, or refused when it answers nothing. */
  async function bridge(req: Request, srv: Server<SocketData>, target: string, headers: Headers): Promise<Response | undefined> {
    const protocols = (req.headers.get("sec-websocket-protocol") ?? "")
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    const forward: Record<string, string> = {};
    for (const [k, v] of headers) if (!/^(sec-websocket-|upgrade$|connection$)/.test(k)) forward[k] = v;
    const up = new WebSocket(target, { headers: forward, protocols } as unknown as string[]);
    up.binaryType = "arraybuffer";
    const opened = await new Promise<boolean>((resolve) => {
      up.onopen = () => resolve(true);
      up.onerror = () => resolve(false);
      up.onclose = () => resolve(false);
      setTimeout(() => resolve(false), 10_000);
    });
    if (!opened) {
      up.close();
      return text(CLOSED, 502);
    }
    const b: Bridge = { up, early: [], client: null };
    up.onmessage = (e) => (b.client ? b.client.send(e.data) : b.early.push(e.data));
    up.onclose = (e) => b.client?.close(sendable(e.code), e.reason);
    const ok = srv.upgrade(req, { data: { bridge: b }, ...(up.protocol ? { headers: { "Sec-WebSocket-Protocol": up.protocol } } : {}) });
    if (ok) return undefined;
    up.close();
    return text("Expected a WebSocket upgrade.", 400);
  }

  /** One request to a port, HTTP or WebSocket, with the client's address and Cortex's cookie taken off. */
  async function toPort(req: Request, srv: Server<SocketData>, port: number, peer: string | null): Promise<Response | undefined> {
    if (port === o.boxPort || (o.portAllowed && !(await o.portAllowed(port)))) return text(NO_PORT, 404);
    const url = new URL(req.url);
    const headers = new Headers(req.headers);
    const cookie = withoutSession(headers.get("cookie"));
    if (cookie) headers.set("cookie", cookie);
    else headers.delete("cookie");
    headers.set("x-forwarded-for", peer ?? "");
    headers.set("x-forwarded-proto", url.protocol.slice(0, -1));
    headers.set("x-forwarded-host", req.headers.get("host") ?? "");
    const target = `${boxOrigin(port)}${url.pathname}${url.search}`;
    if (isUpgrade(req)) return bridge(req, srv, `ws://${target}`, headers);
    try {
      return await proxy(`http://${target}`, { raw: new Request(req, { headers }), redirect: "manual" });
    } catch {
      return text(CLOSED, 502);
    }
  }

  const web = new Hono();
  if (o.webDev) {
    const dev = o.webDev.replace(/\/$/, "");
    web.all("*", async (c) => {
      const url = new URL(c.req.url);
      const res = await proxy(`${dev}${url.pathname}${url.search}`, { raw: c.req.raw, redirect: "manual" }).catch(() => text("The development web server is not answering.", 502));
      res.headers.set("Content-Security-Policy", DEV_CSP);
      return res;
    });
  } else if (o.webRoot) {
    const root = o.webRoot;
    web.use(async (c, next) => {
      await next();
      c.header("Content-Security-Policy", CSP);
    });
    web.use(compress());
    // Hashed names never change content; a missing one is a 404, never index.html cached for a year.
    web.use("/assets/*", async (c, next) => {
      await next();
      if (c.res.status >= 200 && c.res.status < 300) c.header("Cache-Control", "public, max-age=31536000, immutable");
    });
    web.get("/assets/*", serveStatic({ root }), (c) => c.text("Not found", 404));
    // The page, the worker, the manifest and build.json are checked again on every load, so a deploy shows at once.
    web.get("*", async (c, next) => {
      await next();
      c.header("Cache-Control", "no-cache");
    });
    web.get("*", serveStatic({ root }), serveStatic({ root, path: "index.html" }));
  } else web.all("*", (c) => c.text("The web app is not built: run `bun run --cwd web build`.", 503));

  async function handle(listener: Listener, req: Request, srv: Server<SocketData>): Promise<Response | undefined> {
    const address = srv.requestIP(req)?.address;
    const peer = address ? normalize(address) : null;
    if (peer && (await o.boxPeer?.isProxy(peer))) return text("The box cannot reach Cortex.", 403);
    const host = req.headers.get("host") ?? "";
    const route = routeOf(host, listener, o);
    const path = new URL(req.url).pathname;
    switch (route.to) {
      case "cortex": {
        if (path === "/api" || path.startsWith("/api/")) {
          const env: ServerEnv & { server: Server<SocketData> } = { server: srv, requestIP: () => srv.requestIP(req), ...(listener === "tailnet" ? { proto: "https" as const } : {}) };
          return o.api(req, env);
        }
        if (o.webDev && isUpgrade(req)) return bridge(req, srv, `${o.webDev.replace(/^http/, "ws").replace(/\/$/, "")}${path}${new URL(req.url).search}`, new Headers(req.headers));
        return web.fetch(req);
      }
      case "port":
        return toPort(req, srv, route.port, peer);
      case "pattern":
        return o.underPattern(host) ? toPort(req, srv, route.port, peer) : text("Nothing is served at this address.", 404);
      case "none":
        // An on-demand TLS front asks by core's own address, not the name in question.
        if (listener === "main" && path === PATTERN_HOST_ROUTE) return o.api(req, { server: srv, requestIP: () => srv.requestIP(req) });
        return text(listener === "tailnetApps" ? NO_PORT : NONE(parseHost(host)?.host ?? "this address"), 404);
    }
  }

  // One handler for every socket: a port's bridge, or the API's own (the live browser view).
  const api = honoWebsocket as unknown as WebSocketHandler<SocketData>;
  const websocket: WebSocketHandler<SocketData> = {
    open(ws) {
      const b = ws.data.bridge;
      if (!b) return api.open?.(ws);
      b.client = ws;
      for (const m of b.early.splice(0)) ws.send(m);
      if (b.up.readyState >= WebSocket.CLOSING) ws.close(1000);
    },
    message(ws, m) {
      const b = ws.data.bridge;
      if (!b) return api.message(ws, m);
      if (b.up.readyState === WebSocket.OPEN) b.up.send(m);
    },
    close(ws, code, reason) {
      const b = ws.data.bridge;
      if (!b) return api.close?.(ws, code, reason);
      b.up.close(sendable(code), reason);
    },
  };

  return { fetch: (listener: Listener) => (req: Request, srv: Server<SocketData>) => handle(listener, req, srv), websocket };
}
