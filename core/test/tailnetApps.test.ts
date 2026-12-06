// Apps over Tailscale: each app keeps one port on the apps sidecar, core writes that sidecar's serve config, and an app's sign-in is bound to its port.
import { expect, test } from "bun:test";
import { serveConfig } from "../src/adapters/tailscale/index.ts";
import { fakeTailnet } from "../src/adapters/fake/tailnet.ts";
import type { TailnetStatus } from "../src/ports/tailnet.ts";
import { ensurePassword } from "../src/auth/index.ts";
import { rig } from "./helpers.ts";
import { join } from "node:path";

const up = (dnsName: string): TailnetStatus => ({ status: "running", dnsName, authUrl: null, error: null, https: true });
const CORTEX = "cortex.tail1.ts.net";
const APPS = "cortex-apps.tail1.ts.net";
// biome-ignore lint/suspicious/noTemplateCurlyInString: the sidecar expands it
const HOST = "${TS_CERT_DOMAIN}";

test("the serve config gives each port HTTPS to the gateway, and Funnel opens only Cortex's 443", () => {
  const target = "http://gateway-front:8082";
  expect(serveConfig("serve", target, [10001, 10002])).toEqual({
    TCP: { "10001": { HTTPS: true }, "10002": { HTTPS: true } },
    Web: { [`${HOST}:10001`]: { Handlers: { "/": { Proxy: target } } }, [`${HOST}:10002`]: { Handlers: { "/": { Proxy: target } } } },
  });
  expect(serveConfig("funnel", target, [10001])).not.toHaveProperty("AllowFunnel");
  expect(serveConfig("funnel", "http://gateway-front:8081")).toMatchObject({ TCP: { "443": { HTTPS: true } }, AllowFunnel: { [`${HOST}:443`]: true } });
  expect(serveConfig("serve", target, [])).toEqual({});
  expect(serveConfig("off", target, [10001])).toEqual({});
});

async function tailnetRig() {
  const tailnet = fakeTailnet(up(CORTEX));
  const appsTailnet = fakeTailnet(up(APPS));
  const r = rig([], { tailnet, appsTailnet });
  await r.access.setTailscale("serve");
  const t = r.store.createTask({ model: "fake" });
  const app = async (id: string, name: string, port: number) => {
    await r.jobs.start(t, { id, command: "bun serve.ts", cwd: "." });
    return r.jobs.keep(id, { name, port });
  };
  return { r, t, app, appsTailnet };
}

test("each app gets the lowest free tailnet port once and keeps it; the apps sidecar serves every app's port, never Funnel", async () => {
  const { r, app, appsTailnet } = await tailnetRig();
  expect((await app("j_ts000001", "notes", 8000)).tsPort).toBe(10001);
  expect((await app("j_ts000002", "dash", 8001)).tsPort).toBe(10002);
  expect(appsTailnet.ports.at(-1)).toEqual([10001, 10002]);
  expect(appsTailnet.written.at(-1)).toBe("serve");
  // Renaming keeps the port.
  expect(r.jobs.keep("j_ts000001", { name: "notes2", port: 8000 }).tsPort).toBe(10001);
  await r.jobs.deleteApp("j_ts000001");
  expect(appsTailnet.ports.at(-1)).toEqual([10002]);
  expect((await app("j_ts000003", "api", 8002)).tsPort).toBe(10001);
  expect(r.store.job("j_ts000002")!.tsPort).toBe(10002);
  // A stopped app keeps its port, so it answers with the stopped page.
  await r.jobs.stop("j_ts000002", "user");
  await r.access.setTailscale("serve");
  expect(appsTailnet.ports.at(-1)).toEqual([10001, 10002]);
  await r.access.setTailscale("off");
  expect(appsTailnet.written.at(-1)).toBe("off");
  r.close();
});

test("from Cortex's tailnet name, apps open on the apps sidecar's port, and a sign-in works only on that port without Cortex's cookie", async () => {
  const { r, app } = await tailnetRig();
  await app("j_ts000001", "notes", 8000);
  await app("j_ts000002", "dash", 8001);
  await ensurePassword(r.store, join(r.dir, "pw"), "pw");
  const login = await r.api.request(`https://${CORTEX}/api/auth/login`, { method: "POST", headers: { host: CORTEX, "content-type": "application/json" }, body: JSON.stringify({ password: "pw" }) });
  const setCookie = login.headers.get("set-cookie")!;
  expect(setCookie).toMatch(/^__Host-cortex_session=[\w-]+; Max-Age=\d+; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
  const session = setCookie.split(";")[0]!;
  const call = (method: string, path: string) => r.api.request(`https://${CORTEX}/api${path}`, { method, headers: { host: CORTEX, cookie: session } });

  // Over HTTPS only the __Host- name counts: a plain cortex_session an app tossed onto the tailnet's domain is ignored, and cannot shadow it.
  const value = session.slice(session.indexOf("=") + 1);
  expect((await r.api.request(`https://${CORTEX}/api/tasks`, { headers: { host: CORTEX, cookie: `cortex_session=${value}` } })).status).toBe(401);
  expect((await r.api.request(`https://${CORTEX}/api/tasks`, { headers: { host: CORTEX, cookie: `cortex_session=tossed; ${session}` } })).status).toBe(200);
  // Over plain HTTP the session cookie keeps its plain name.
  const plain = await r.api.request("http://localhost/api/auth/login", {
    method: "POST",
    headers: { host: "localhost", "content-type": "application/json" },
    body: JSON.stringify({ password: "pw" }),
  });
  expect(plain.headers.get("set-cookie")).toMatch(/^cortex_session=[\w-]+;/);
  const gw = (path: string, host: string, cookie?: string) => r.api.request(`http://x/api${path}`, { headers: { host, ...(cookie ? { cookie } : {}) } });

  const apps = await (await call("GET", "/apps")).json();
  expect(apps.map((a: { url: string }) => a.url).sort()).toEqual([`https://${APPS}:10001`, `https://${APPS}:10002`]);
  const signIn = async (id: string, host: string) => {
    const { url } = await (await call("POST", `/apps/${id}/open`)).json();
    expect(url).toStartWith(`https://${host}/__cortex/auth?token=`);
    const res = await gw(`/apps/exchange?token=${new URL(url).searchParams.get("token")}`, host);
    return { res, url: url as string, cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "" };
  };

  // A link for one port does not sign in on another.
  const { url } = await (await call("POST", "/apps/j_ts000001/open")).json();
  expect((await gw(`/apps/exchange?token=${new URL(url).searchParams.get("token")}`, `${APPS}:10002`)).status).toBe(401);

  const notes = await signIn("j_ts000001", `${APPS}:10001`);
  const dash = await signIn("j_ts000002", `${APPS}:10002`);
  expect(notes.cookie).toStartWith("cortex_app_10001=");
  expect(dash.cookie).toStartWith("cortex_app_10002=");

  // The browser sends every cookie of the shared name to each port: the app sees only its own, never Cortex's or another app's sign-in.
  const all = `${session}; cortex_session=${value}; ${notes.cookie}; ${dash.cookie}; theme=dark`;
  const ok = await gw("/apps/auth", `${APPS}:10001`, all);
  expect(ok.status).toBe(200);
  expect(ok.headers.get("x-upstream")).toBe("box:8000");
  expect(ok.headers.get("x-app-cookie")).toBe("theme=dark");
  expect((await gw("/apps/auth", `${APPS}:10002`, all)).headers.get("x-upstream")).toBe("box:8001");
  // One app's sign-in, or Cortex's session, does not open another port.
  expect((await gw("/apps/auth", `${APPS}:10002`, `${session}; ${notes.cookie}`)).status).toBe(401);
  expect((await gw("/apps/auth", `${APPS}:10002`, notes.cookie.replace("_10001=", "_10002="))).status).toBe(401);
  expect((await gw("/apps/auth", `${APPS}:10003`, all)).status).toBe(401);
  // The apps name is not a Cortex host.
  expect((await r.api.request(`https://${APPS}:10001/api/auth`, { headers: { host: `${APPS}:10001`, cookie: session } })).status).toBe(421);
  r.close();
});

test("Open from Cortex's tailnet name says so when the apps sidecar is not serving", async () => {
  const { r, app, appsTailnet } = await tailnetRig();
  await app("j_ts000001", "notes", 8000);
  appsTailnet.current = { status: "needs-key", dnsName: null, authUrl: "https://login.tailscale.com/a/x", error: null, https: false };
  const state = await r.access.state({ url: `https://${CORTEX}`, proto: "https", host: CORTEX, port: "", kind: "name" });
  expect(state.tailscale.apps).toMatchObject({ status: "needs-key", authUrl: "https://login.tailscale.com/a/x" });
  expect(state.modes.at(-1)).toMatchObject({ mode: "tailscale", status: "unavailable" });
  await ensurePassword(r.store, join(r.dir, "pw"), "pw");
  const login = await r.api.request(`https://${CORTEX}/api/auth/login`, { method: "POST", headers: { host: CORTEX, "content-type": "application/json" }, body: JSON.stringify({ password: "pw" }) });
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const res = await r.api.request(`https://${CORTEX}/api/apps/j_ts000001/open`, { method: "POST", headers: { host: CORTEX, cookie } });
  expect(res.status).toBe(409);
  expect((await res.json()).error).toContain("apps sidecar");
  r.close();
});

test("before the apps sidecar's status is read, a tailnet name with a port still finds its app, and an unknown port says so", async () => {
  const { r, app, appsTailnet } = await tailnetRig();
  await app("j_ts000001", "notes", 8000);
  appsTailnet.current = { status: "missing", dnsName: null, authUrl: null, error: null, https: false };
  await r.access.refresh();
  const gw = (host: string) => r.api.request("http://x/api/apps/auth", { headers: { host } });
  expect(await (await gw(`${APPS}:10001`)).text()).toContain("Open this app from Cortex");
  const unknown = await (await gw(`${APPS}:10009`)).text();
  expect(unknown).toContain("No app has this port");
  expect(unknown).not.toContain("CORTEX_HOSTS");
  r.close();
});
