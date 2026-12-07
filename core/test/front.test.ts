// Core's front: Cortex's names get the web app and /api, a port's name goes to the box without Cortex's session cookie, and every other name gets nothing.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CSP } from "@cortex/shared";
import { createFront, routeOf, withoutSession, type FrontDeps, type Listener } from "../src/http/front.ts";
import { proxyCheck } from "../src/http/peer.ts";
import { boxOwnsPort } from "../src/system/allInOne.ts";

const serves = (h: string) => ["localhost", "cortex.example.com"].includes(new URL(`http://${h}`).hostname) || /^\d+\.\d+\.\d+\.\d+$/.test(new URL(`http://${h}`).hostname);
const route = (host: string, listener: Listener = "main", ipDns = "sslip.io") => routeOf(host, listener, { ipDns, serves });

test("a port's name goes to the box only under localhost or the IP DNS domain; any other p<port> name needs the pattern", () => {
  for (const host of ["p5173.localhost:8791", "p5173.localhost", "p5173.127-0-0-1.sslip.io:8791", "p5173.100-64-1-2.sslip.io:8791", "p5173.2001-db8--1.sslip.io", "P5173.LOCALHOST"])
    expect(route(host)).toEqual({ to: "port", port: 5173 });
  for (const host of ["p5173.evil.example", "p5173.evil.example:8791", "p5173.localhost.evil.example", "p5173.127-0-0-1.sslip.io.evil.example", "p5173.127-0-0-1.nip.io"])
    expect(route(host)).toEqual({ to: "pattern", port: 5173 });
  for (const host of ["notes.localhost", "notes.127-0-0-1.sslip.io", "p05173.localhost", "p.localhost", "xp5173.localhost", "p5173", "p70000.localhost", "", "a b"])
    expect(route(host)).toEqual({ to: "none" });
  expect(route("p5173.127-0-0-1.nip.io:8791", "main", "nip.io")).toEqual({ to: "port", port: 5173 });
  expect(route("p5173.127-0-0-1.sslip.io:8791", "main", "nip.io")).toEqual({ to: "pattern", port: 5173 });
});

test("Cortex is served on its own names and never under the IP DNS domain, whatever the API's host check says", () => {
  for (const host of ["localhost:8791", "192.0.2.10:8791", "cortex.example.com"]) expect(route(host)).toEqual({ to: "cortex" });
  expect(routeOf("cortex.192-0-2-10.sslip.io", "main", { ipDns: "sslip.io", serves: () => true })).toEqual({ to: "none" });
  expect(route("other.example.com")).toEqual({ to: "none" });
});

test("the tailnet listener serves only Cortex; its app port serves only ports under the IP DNS domain", () => {
  expect(route("p5173.localhost", "tailnet")).toEqual({ to: "cortex" });
  expect(route("p5173.100-64-1-2.sslip.io:8791", "tailnetApps")).toEqual({ to: "port", port: 5173 });
  for (const host of ["cortex.tail1.ts.net", "localhost", "p5173.localhost", "100.64.1.2:8791", "p5173.apps.example.com"]) expect(route(host, "tailnetApps")).toEqual({ to: "none" });
});

test("Cortex's session cookie is taken off under either name, and the app's own cookies stay", () => {
  expect(withoutSession("cortex_session=abc")).toBeNull();
  expect(withoutSession("__Host-cortex_session=abc")).toBeNull();
  expect(withoutSession(null)).toBeNull();
  expect(withoutSession("theme=dark; cortex_session=abc; sid=1")).toBe("theme=dark; sid=1");
  expect(withoutSession("__Host-cortex_session=abc; theme=dark")).toBe("theme=dark");
  expect(withoutSession("theme=dark; __Host-cortex_session=abc; cortex_session=def")).toBe("theme=dark");
  expect(withoutSession("cortex_session=abc; __Host-cortex_session=def; theme=dark")).toBe("theme=dark");
  // Two Cookie headers joined into one.
  expect(withoutSession("theme=dark, cortex_session=abc")).toBe("theme=dark");
  expect(withoutSession("theme=dark; my_cortex_session_note=1")).toBe("theme=dark; my_cortex_session_note=1");
});

test("beside core, a port opens only when every socket listening on it is the box's", async () => {
  const owners = new Map([
    [8000, [10001]],
    [8001, [0]],
    [8002, [10001, 0]],
  ]);
  const allowed = boxOwnsPort(10001, async (p) => owners.get(p) ?? []);
  expect(await allowed(8000)).toBe(true);
  for (const p of [8001, 8002, 8003]) expect(await allowed(p)).toBe(false);
});

// A stand-in for an app in the box: it echoes what it was sent, redirects, gzips, and echoes WebSocket messages.
let app: ReturnType<typeof Bun.serve<{ protocol: string }>>;
const core: ReturnType<typeof Bun.serve>[] = [];
let webRoot: string;
const apiSeen: { url: string; proto?: string }[] = [];

beforeAll(() => {
  app = Bun.serve<{ protocol: string }>({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req, srv) {
      const url = new URL(req.url);
      if (req.headers.get("upgrade") === "websocket") {
        const protocol = req.headers.get("sec-websocket-protocol")?.split(",")[0]?.trim() ?? "";
        return srv.upgrade(req, { data: { protocol }, headers: protocol ? { "Sec-WebSocket-Protocol": protocol } : {} }) ? undefined : new Response("no", { status: 400 });
      }
      if (url.pathname === "/redirect") return Response.redirect("http://elsewhere.example/", 302);
      if (url.pathname === "/gzip") return new Response(Bun.gzipSync("hello gzip"), { headers: { "content-encoding": "gzip", "content-type": "text/plain" } });
      return Response.json({ path: url.pathname + url.search, headers: Object.fromEntries(req.headers), method: req.method, body: req.body ? "body" : null });
    },
    websocket: {
      open(ws) {
        ws.send(`protocol:${ws.data.protocol}`);
      },
      message(ws, m) {
        ws.send(typeof m === "string" ? `echo:${m}` : m);
      },
    },
  });
  webRoot = mkdtempSync(join(tmpdir(), "cortex-web-"));
  mkdirSync(join(webRoot, "assets"));
  writeFileSync(join(webRoot, "index.html"), "<!doctype html><title>Cortex</title>");
  writeFileSync(join(webRoot, "assets", "app-abc123.js"), `console.log(${JSON.stringify("x".repeat(4000))});`);
  writeFileSync(join(webRoot, "build.json"), '{"id":"1"}');
});

afterAll(() => {
  app.stop(true);
  for (const s of core) s.stop(true);
});

function start(o: Partial<FrontDeps> = {}) {
  const front = createFront({
    api: (req, env) => {
      apiSeen.push({ url: req.url, ...((env as { proto?: string }).proto ? { proto: (env as { proto: string }).proto } : {}) });
      return Response.json({ api: true });
    },
    ipDns: "sslip.io",
    serves,
    underPattern: (h) => h.endsWith(".apps.example.com"),
    boxHost: "127.0.0.1",
    boxPort: 8793,
    webRoot,
    ...o,
  });
  const listen = (kind: Listener) => {
    const s = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: front.fetch(kind), websocket: front.websocket });
    core.push(s);
    return `http://127.0.0.1:${s.port}`;
  };
  return { main: listen("main"), tailnet: listen("tailnet"), tailnetApps: listen("tailnetApps") };
}

const get = (base: string, path: string, host: string, headers: Record<string, string> = {}) => fetch(`${base}${path}`, { headers: { host, ...headers }, redirect: "manual" });

test("a request to a port reaches the box with the Host kept, the client's address set and Cortex's cookie gone", async () => {
  const { main } = start();
  const res = await get(main, "/x?y=1", `p${app.port}.localhost:8791`, { cookie: "theme=dark; cortex_session=abc; __Host-cortex_session=def", "x-forwarded-for": "6.6.6.6" });
  expect(res.status).toBe(200);
  const seen = (await res.json()) as { path: string; headers: Record<string, string> };
  expect(seen.path).toBe("/x?y=1");
  expect(seen.headers.host).toBe(`p${app.port}.localhost:8791`);
  expect(seen.headers.cookie).toBe("theme=dark");
  expect(seen.headers["x-forwarded-for"]).toBe("127.0.0.1");
  expect(seen.headers["x-forwarded-host"]).toBe(`p${app.port}.localhost:8791`);
  // Only the session cookie: with nothing else, no Cookie header at all.
  const bare = (await (await get(main, "/", `p${app.port}.localhost`, { cookie: "cortex_session=abc" })).json()) as { headers: Record<string, string> };
  expect(bare.headers.cookie).toBeUndefined();
  expect(apiSeen.some((s) => s.url.includes("/x?y=1"))).toBe(false);
});

test("a port's redirect is passed back, not followed, and a compressed answer arrives intact", async () => {
  const { main } = start();
  const r = await get(main, "/redirect", `p${app.port}.127-0-0-1.sslip.io`);
  expect(r.status).toBe(302);
  expect(r.headers.get("location")).toBe("http://elsewhere.example/");
  expect(await (await get(main, "/gzip", `p${app.port}.localhost`)).text()).toBe("hello gzip");
  // An upload streams through.
  const post = await fetch(`${main}/up`, { method: "POST", headers: { host: `p${app.port}.localhost` }, body: "data" });
  expect(((await post.json()) as { method: string; body: string }).body).toBe("body");
});

test("WebSockets to a port are bridged with the chosen protocol, and Cortex's cookie stays behind", async () => {
  const { main } = start();
  const ws = new WebSocket(`${main.replace("http", "ws")}/sock`, { headers: { host: `p${app.port}.localhost`, cookie: "cortex_session=abc" }, protocols: ["vite-hmr"] } as unknown as string[]);
  const got: string[] = [];
  await new Promise<void>((resolve, reject) => {
    ws.onmessage = (e) => {
      got.push(String(e.data));
      if (got.length === 1) ws.send("hi");
      if (got.length === 2) resolve();
    };
    ws.onerror = () => reject(new Error("socket failed"));
  });
  expect(ws.protocol).toBe("vite-hmr");
  expect(got).toEqual(["protocol:vite-hmr", "echo:hi"]);
  ws.close();
});

test("the box daemon's port, a port core refuses and a closed port answer plainly", async () => {
  const { main } = start({ boxPort: app.port, portAllowed: async (p) => p !== 1 });
  expect((await get(main, "/", `p${app.port}.localhost`)).status).toBe(404);
  expect((await get(main, "/", "p1.localhost")).status).toBe(404);
  const closed = await get(main, "/", "p9.localhost");
  expect(closed.status).toBe(502);
  expect(await closed.text()).toContain("Nothing answers on this port");
});

test("a name under the owner's pattern reaches the port; any other name gets nothing, and the box's address is refused everywhere", async () => {
  const { main } = start({ boxPeer: proxyCheck("box", async () => ["127.0.0.1"]) });
  expect((await get(main, "/", "localhost")).status).toBe(403);
  const { main: open } = start();
  expect((await get(open, "/", `p${app.port}.apps.example.com`)).status).toBe(200);
  expect((await get(open, "/", `p${app.port}.evil.example`)).status).toBe(404);
  const none = await get(open, "/api/auth", "evil.example");
  expect(none.status).toBe(404);
  expect(await none.text()).toContain("CORTEX_HOSTS");
  // An on-demand TLS front's question reaches the API from core's own address.
  expect((await get(open, "/api/apps/host?domain=p1.apps.example.com", "core-front:8792")).status).toBe(200);
});

test("the web app carries the CSP and its cache rules; the API and ports do not get the CSP", async () => {
  const { main } = start();
  const page = await get(main, "/t/abc", "localhost");
  expect(await page.text()).toContain("<title>Cortex</title>");
  expect(page.headers.get("content-security-policy")).toBe(CSP);
  expect(page.headers.get("cache-control")).toBe("no-cache");
  const asset = await get(main, "/assets/app-abc123.js", "localhost", { "accept-encoding": "gzip" });
  expect(asset.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  expect(asset.headers.get("content-security-policy")).toBe(CSP);
  expect(asset.headers.get("content-encoding")).toBe("gzip");
  const missing = await get(main, "/assets/gone-123.js", "localhost");
  expect(missing.status).toBe(404);
  expect(missing.headers.get("cache-control")).toBeNull();
  expect((await get(main, "/build.json", "localhost")).headers.get("cache-control")).toBe("no-cache");
  expect((await get(main, "/../../etc/passwd", "localhost")).headers.get("content-type")).toContain("text/html");
  const api = await get(main, "/api/health", "localhost");
  expect(((await api.json()) as { api: boolean }).api).toBe(true);
  expect(api.headers.get("content-security-policy")).toBeNull();
  expect((await get(main, "/", `p${app.port}.localhost`)).headers.get("content-security-policy")).toBeNull();
});

test("behind the Tailscale sidecar the API sees HTTPS, and the app port serves no Cortex", async () => {
  const { tailnet, tailnetApps } = start();
  await get(tailnet, "/api/access", "cortex.tail1.ts.net");
  expect(apiSeen.at(-1)).toMatchObject({ proto: "https" });
  expect((await get(tailnetApps, "/api/auth", "cortex.tail1.ts.net")).status).toBe(404);
  expect((await get(tailnetApps, "/", `p${app.port}.100-64-1-2.sslip.io:8791`)).status).toBe(200);
});
