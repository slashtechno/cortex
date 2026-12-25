// Core's front: Cortex's names get the web app and /api, a port's name goes to the box without Cortex's session cookie, and every other name gets nothing.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CSP } from "@cortex/shared";
import { createFront, routeOf, withoutSession, type FrontDeps, type Listener } from "../src/http/front.ts";
import { proxyCheck } from "../src/http/peer.ts";
import { appAt } from "../src/apps/index.ts";
import { createAppGate, type AppGate } from "../src/apps/gate.ts";
import { readAccessEnv } from "../src/access/env.ts";

const serves = (h: string) => ["localhost", "cortex.example.com"].includes(new URL(`http://${h}`).hostname) || /^\d+\.\d+\.\d+\.\d+$/.test(new URL(`http://${h}`).hostname);
const hosts = { sites: readAccessEnv({ CORTEX_URL: "https://cortex.example.com", CORTEX_APPS_URL: "https://p{port}-cortex.example.com" }).sites };
const appAtHere = (h: string, proto: "http" | "https") => appAt(h, hosts, proto);
const route = (host: string, listener: Listener = "main") => routeOf(host, listener, { serves, appAt: appAtHere });
const port = (r: ReturnType<typeof route>) => (r.to === "port" ? r.port : r.to);

test("a port's name goes to the box only under localhost, sslip.io or a site's template", () => {
  for (const host of [
    "p5173.localhost:8791",
    "p5173.localhost",
    "p5173.127-0-0-1.sslip.io:8791",
    "p5173.100-64-1-2.sslip.io:8791",
    "p5173.2001-db8--1.sslip.io",
    "P5173.LOCALHOST",
    "p5173-cortex.example.com",
  ])
    expect(port(route(host))).toBe(5173);
  for (const host of ["p5173.evil.example", "p5173.localhost.evil.example", "p5173.127-0-0-1.sslip.io.evil.example", "p5173.127-0-0-1.nip.io", "p5173.cortex.example.com"])
    expect(route(host)).toEqual({ to: "none" });
  for (const host of ["notes.localhost", "notes.127-0-0-1.sslip.io", "p05173.localhost", "p.localhost", "xp5173.localhost", "p5173", "p70000.localhost", "", "a b"])
    expect(route(host)).toEqual({ to: "none" });
});

test("Cortex is served on its own names and never under sslip.io, whatever the API's host check says", () => {
  for (const host of ["localhost:8791", "192.0.2.10:8791", "cortex.example.com"]) expect(route(host)).toEqual({ to: "cortex" });
  expect(routeOf("cortex.192-0-2-10.sslip.io", "main", { serves: () => true, appAt: appAtHere })).toEqual({ to: "none" });
  expect(route("other.example.com")).toEqual({ to: "none" });
  expect(route("p5173.localhost", "tailnet")).toEqual({ to: "cortex" });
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
  expect(withoutSession('prefs={"a":1,"b":2}; cortex_session=abc')).toBe('prefs={"a":1,"b":2}');
  // The app gate's cookie never reaches the app either.
  expect(withoutSession("theme=dark; cortex_app=d_1.sig; __Host-cortex_app=d_1.sig")).toBe("theme=dark");
});

// A stand-in for an app in the box: it echoes what it was sent, redirects, gzips, and echoes WebSocket messages.
let app: ReturnType<typeof Bun.serve<{ protocol: string }>>;
const core: ReturnType<typeof Bun.serve>[] = [];
let webRoot: string;
const apiSeen: { url: string; proto?: string; proxy?: { user: string | null; client: string | null } }[] = [];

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
  rmSync(webRoot, { recursive: true, force: true });
});

function start(o: Partial<FrontDeps> = {}) {
  const front = createFront({
    api: (req, env) => {
      const e = env as { proto?: string; proxy?: { user: string | null; client: string | null } };
      apiSeen.push({ url: req.url, ...(e.proto ? { proto: e.proto } : {}), ...(e.proxy ? { proxy: e.proxy } : {}) });
      return Response.json({ api: true });
    },
    serves,
    appAt: appAtHere,
    gate: OPEN,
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
  return { main: listen("main"), tailnet: listen("tailnet") };
}

// Lets every app request through, for the tests of what reaches the box.
const OPEN: AppGate = { ticket: () => "", check: () => null };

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

test("the box daemon's port and a closed port answer plainly", async () => {
  const { main } = start({ boxPort: app.port });
  expect((await get(main, "/", `p${app.port}.localhost`)).status).toBe(404);
  const closed = await get(main, "/", "p9.localhost");
  expect(closed.status).toBe(502);
  expect(await closed.text()).toContain("Nothing answers on this port");
});

test("a site's template name reaches the port; any other name gets nothing, and the box's address is refused everywhere", async () => {
  const { main } = start({ boxPeer: proxyCheck("box", async () => ["127.0.0.1"]) });
  expect((await get(main, "/", "localhost")).status).toBe(403);
  const { main: open } = start();
  expect((await get(open, "/", `p${app.port}-cortex.example.com`)).status).toBe(200);
  expect((await get(open, "/", `p${app.port}.evil.example`)).status).toBe(404);
  const none = await get(open, "/api/auth", "evil.example");
  expect(none.status).toBe(404);
  expect(await none.text()).toContain("CORTEX_URL");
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
  const api = await get(main, "/api/health/live", "localhost");
  expect(((await api.json()) as { api: boolean }).api).toBe(true);
  expect(api.headers.get("content-security-policy")).toBeNull();
  expect((await get(main, "/", `p${app.port}.localhost`)).headers.get("content-security-policy")).toBeNull();
});

test("behind the Tailscale sidecar the API sees HTTPS; its app port reaches the main listener's ports", async () => {
  const { main, tailnet } = start();
  await get(tailnet, "/api/access", "cortex.tail1.ts.net");
  expect(apiSeen.at(-1)).toMatchObject({ proto: "https" });
  expect((await get(main, "/", `p${app.port}.100-64-1-2.sslip.io:8791`)).status).toBe(200);
});

test("an app opens only for a signed-in browser: a page goes to Cortex to sign in, a ticket becomes the app's own cookie", async () => {
  let now = 1_000_000;
  const alive = new Set(["d_1"]);
  const gate = createAppGate({ key: Buffer.alloc(32, 1), alive: (id) => alive.has(id), days: () => 30, now: () => now });
  const { main } = start({ gate });
  const host = `p${app.port}-cortex.example.com`;
  const page = await get(main, "/notes?x=1", host, { accept: "text/html" });
  expect(page.status).toBe(302);
  expect(page.headers.get("location")).toBe(`https://cortex.example.com/api/auth/app?to=${encodeURIComponent(`https://${host}/notes?x=1`)}`);
  // A fetch or a socket gets a 401 it can show, never a redirect it cannot follow.
  expect((await get(main, "/data", host, { accept: "application/json" })).status).toBe(401);
  const ticket = gate.ticket("d_1", host);
  // A ticket for another name is refused.
  expect((await get(main, `/.cortex/enter?t=${ticket}&next=/`, `p1-cortex.example.com`)).status).toBe(403);
  expect((await get(main, `/.cortex/enter?t=${ticket}&next=//evil.example`, host)).status).toBe(403);
  const enter = await get(main, `/.cortex/enter?t=${encodeURIComponent(ticket)}&next=${encodeURIComponent("/notes?x=1")}`, host);
  expect(enter.status).toBe(302);
  expect(enter.headers.get("location")).toBe("/notes?x=1");
  const set = enter.headers.get("set-cookie")!;
  expect(set).toStartWith("__Host-cortex_app=");
  expect(set).toContain("HttpOnly");
  expect(set).toContain("Secure");
  // Once only.
  expect((await get(main, `/.cortex/enter?t=${encodeURIComponent(ticket)}&next=/`, host)).status).toBe(403);
  const cookie = set.split(";")[0]!;
  const seen = (await (await get(main, "/notes", host, { cookie: `${cookie}; theme=dark` })).json()) as { headers: Record<string, string> };
  expect(seen.headers.cookie).toBe("theme=dark");
  // The cookie is the app name's own, and signing the device out closes the app.
  expect((await get(main, "/", "p1-cortex.example.com", { cookie })).status).toBe(401);
  alive.delete("d_1");
  expect((await get(main, "/notes", host, { cookie })).status).toBe(401);
  // An old ticket is useless.
  alive.add("d_1");
  const late = gate.ticket("d_1", host);
  now += 31_000;
  expect((await get(main, `/.cortex/enter?t=${encodeURIComponent(late)}&next=/`, host)).status).toBe(403);
});

test("a proxy's forwarded address is believed only from it, and no proxy's user header opens an app", async () => {
  const gate = createAppGate({ key: Buffer.alloc(32, 1), alive: () => false, days: () => 30 });
  const host = `p${app.port}-cortex.example.com`;
  const headers = { "remote-user": "owner", "x-forwarded-for": "6.6.6.6, 203.0.113.9", "x-forwarded-proto": "https" };
  const here = async () => ["127.0.0.1"];
  const { main: forwarded } = start({ proxy: proxyCheck("cloudflared", here) });
  const seen = (await (await get(forwarded, "/", host, headers)).json()) as { headers: Record<string, string> };
  expect(seen.headers["x-forwarded-for"]).toBe("203.0.113.9");
  expect(seen.headers["x-forwarded-proto"]).toBe("https");
  const { main: direct } = start();
  expect(((await (await get(direct, "/", host, headers)).json()) as { headers: Record<string, string> }).headers["x-forwarded-for"]).toBe("127.0.0.1");
  // App names are wildcards a sign-in proxy rarely guards, so its user header is never an app's sign-in.
  const { main: signIn } = start({ gate, signInProxy: proxyCheck("caddy", here) });
  expect((await get(signIn, "/", host, headers)).status).toBe(401);
});

test("on Cortex's names the API hears a sign-in proxy's user, a forwarding proxy's address alone, and nothing from any other peer or the sidecar", async () => {
  const here = async () => ["127.0.0.1"];
  const elsewhere = async () => ["10.9.9.9"];
  const headers = { "remote-user": "owner", "x-forwarded-for": "203.0.113.9" };
  const seen = async (o: Partial<FrontDeps>, listener: "main" | "tailnet" = "main") => {
    const s = start(o);
    await get(s[listener], "/api/auth", "cortex.example.com", headers);
    return apiSeen.at(-1)!.proxy;
  };
  expect(await seen({ signInProxy: proxyCheck("caddy", here) })).toMatchObject({ user: "owner", client: "203.0.113.9" });
  expect(await seen({ proxy: proxyCheck("cloudflared", here) })).toMatchObject({ user: null, client: "203.0.113.9" });
  expect(await seen({ signInProxy: proxyCheck("caddy", elsewhere) })).toBeUndefined();
  expect(await seen({ signInProxy: proxyCheck("caddy", here) }, "tailnet")).toBeUndefined();
});
