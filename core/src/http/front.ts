// Everything core's listeners serve: the web app, /api, and each port's own name, proxied to that port in the box behind the app gate, without Cortex's cookies.
// A port's name can only point here: `p<port>.localhost`, a name under sslip.io (it resolves to the address written in it), or a site's apps template.
// Any other name is refused, so a foreign name resolved to this address reads nothing (DNS rebinding).
import type { Server, ServerWebSocket, WebSocketHandler } from "bun";
import { Hono } from "hono";
import { serveStatic, websocket as honoWebsocket } from "hono/bun";
import { compress } from "hono/compress";
import { proxy } from "hono/proxy";
import { CSP, DEV_CSP, LINK_MAX_BYTES } from "@cortex/shared";
import { parseHost, type AppAt } from "../apps/index.ts";
import { underIpDns } from "../apps/hosts.ts";
import { SESSION_COOKIE } from "./auth.ts";
import { APP_COOKIE, type AppGate } from "../apps/gate.ts";
import { normalize, proxyFacts, type ProxyCheck, type ServerEnv } from "./peer.ts";

/** `main` is Cortex's port, and the sidecar's tailnet app port; `tailnet` is the Tailscale sidecar's HTTPS target (Cortex only). */
export type Listener = "main" | "tailnet";

export type Route = { to: "cortex" } | ({ to: "port" } & AppAt) | { to: "none" };

/** Where a request goes by its Host header: Cortex's own names first, then a port's. Cortex is never served under sslip.io. */
export function routeOf(
  hostHeader: string | null | undefined,
  listener: Listener,
  o: { serves: (host: string) => boolean; appAt: (host: string, proto: "http" | "https") => AppAt | null },
  proto: "http" | "https" = "http",
): Route {
  if (listener === "tailnet") return { to: "cortex" };
  const host = parseHost(hostHeader)?.host;
  if (!host || !hostHeader) return { to: "none" };
  if (!underIpDns(host) && o.serves(hostHeader)) return { to: "cortex" };
  const app = o.appAt(hostHeader, proto);
  return app ? { to: "port", ...app } : { to: "none" };
}

const SESSION_NAMES = new Set([SESSION_COOKIE, `__Host-${SESSION_COOKIE}`, APP_COOKIE, `__Host-${APP_COOKIE}`]);

/** A Cookie header without Cortex's session and app cookies, under either name, matched by exact name; null when nothing is left. Two headers joined by a comma read as one. */
export function withoutSession(cookie: string | null): string | null {
  const isSession = (pair: string) => SESSION_NAMES.has((pair.includes("=") ? pair.slice(0, pair.indexOf("=")) : pair).trim());
  // A comma inside an app's own value stays; only a comma-joined session pair is taken out.
  const kept = (cookie ?? "")
    .split(";")
    .map((p) =>
      p
        .split(",")
        .filter((seg) => !isSession(seg))
        .join(",")
        .trim(),
    )
    .filter(Boolean);
  return kept.length ? kept.join("; ") : null;
}

const isUpgrade = (req: Request) => req.headers.get("upgrade")?.toLowerCase() === "websocket";

// Codes a peer may send in a close frame; the reserved ones (no status, abnormal, TLS) become a plain close.
const sendable = (code: number) => (code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000);

type Bridge = { up: WebSocket; early: (string | ArrayBuffer)[]; client: ServerWebSocket<unknown> | null };
type SocketData = { bridge?: Bridge };

export type FrontDeps = {
  /** The API's fetch: /api on Cortex's own names. */
  api: (req: Request, env: unknown) => Response | Promise<Response>;
  /** Whether a Host header names Cortex (the API's host check). */
  serves: (host: string) => boolean;
  /** The port a Host header names and the Cortex it belongs to (apps' `at`). */
  appAt: (host: string, proto: "http" | "https") => AppAt | null;
  /** Lets an app's request through only for a browser signed in to Cortex. */
  gate: AppGate;
  /** CORTEX_PROXY: the peers whose X-Forwarded-For and X-Forwarded-Proto are believed. */
  proxy?: ProxyCheck;
  /** CORTEX_SIGN_IN_PROXY: the peers whose Remote-User reaches the API too. */
  signInProxy?: ProxyCheck;
  /** The host a port is reached at: the box container, or loopback when the box runs beside core. */
  boxHost: string;
  /** The box daemon's own port, never opened. */
  boxPort: number;
  /** Peers that are the box; refused everywhere. */
  boxPeer?: ProxyCheck;
  /** The built web app (web/dist); null when absent. */
  webRoot: string | null;
  /** Development: Vite's address, proxied in place of the built app. */
  webDev?: string | null;
};

const text = (body: string, status: number) => new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
// An app port that has not accepted the WebSocket by then is treated as closed.
const UPSTREAM_OPEN_MS = 10_000;
const NO_PORT = "No port at this address.";
const CLOSED = "Nothing answers on this port. Tasks in Cortex lists the open ports.";
const NONE = (host: string) => `Nothing is served at ${host}. If this is the address of Cortex itself, set it as CORTEX_URL (in the .env file beside compose.yml) and restart Cortex.`;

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
      setTimeout(() => resolve(false), UPSTREAM_OPEN_MS);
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
  async function toPort(req: Request, srv: Server<SocketData>, port: number, peer: string | null, proto: "http" | "https"): Promise<Response | undefined> {
    const url = new URL(req.url);
    const headers = new Headers(req.headers);
    const cookie = withoutSession(headers.get("cookie"));
    if (cookie) headers.set("cookie", cookie);
    else headers.delete("cookie");
    headers.set("x-forwarded-for", peer ?? "");
    headers.set("x-forwarded-proto", proto);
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
    // The sidecar's HTTPS listener is never a proxy's, so Funnel traffic cannot claim an address or a user.
    const signIn = listener === "main" && !!peer && !!(await o.signInProxy?.isProxy(peer));
    const forwards = signIn || (listener === "main" && !!peer && !!(await o.proxy?.isProxy(peer)));
    const facts = forwards ? proxyFacts(req.headers, signIn) : undefined;
    const host = req.headers.get("host") ?? "";
    const route = routeOf(host, listener, o, facts?.proto ?? "http");
    const path = new URL(req.url).pathname;
    switch (route.to) {
      case "cortex": {
        if (path === "/api" || path.startsWith("/api/")) {
          const env: ServerEnv & { server: Server<SocketData> } = {
            server: srv,
            requestIP: () => srv.requestIP(req),
            ...(listener === "tailnet" ? { proto: "https" as const } : {}),
            ...(facts ? { proxy: facts } : {}),
          };
          return o.api(req, env);
        }
        if (o.webDev && isUpgrade(req)) return bridge(req, srv, `${o.webDev.replace(/^http/, "ws").replace(/\/$/, "")}${path}${new URL(req.url).search}`, new Headers(req.headers));
        return web.fetch(req);
      }
      case "port": {
        if (route.port === o.boxPort) return text(NO_PORT, 404);
        const stop = o.gate.check(req, { host, cortex: route.cortex, proto: route.proto });
        return stop ?? toPort(req, srv, route.port, facts?.client ?? peer, route.proto);
      }
      case "none":
        return text(NONE(parseHost(host)?.host ?? "this address"), 404);
    }
  }

  // One handler for every socket: a port's bridge, or the API's own (the live browser view).
  const api = honoWebsocket as unknown as WebSocketHandler<SocketData>;
  const websocket: WebSocketHandler<SocketData> = {
    maxPayloadLength: LINK_MAX_BYTES,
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
