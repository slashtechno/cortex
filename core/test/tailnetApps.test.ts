// Apps over Tailscale: the sidecar forwards one tailnet-only port to the gateway's apps listener, and apps open at sslip.io names for its address.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { serveConfig } from "../src/adapters/tailscale/index.ts";
import { fakeTailnet } from "../src/adapters/fake/tailnet.ts";
import type { TailnetStatus } from "../src/ports/tailnet.ts";
import { ensurePassword } from "../src/auth/index.ts";
import { rig } from "./helpers.ts";

const CORTEX = "cortex.tail1.ts.net";
const APPS = "100-64-1-2.sslip.io:8791";
const up: TailnetStatus = { status: "running", dnsName: CORTEX, authUrl: null, error: null, https: true, ipv4: "100.64.1.2" };
// biome-ignore lint/suspicious/noTemplateCurlyInString: the sidecar expands it
const HOST = "${TS_CERT_DOMAIN}";

test("the serve config gives Cortex HTTPS on 443 and forwards the app port, which Funnel never opens", () => {
  const web = "http://gateway-front:8081";
  const apps = "gateway-front:8082";
  expect(serveConfig("serve", web, apps)).toEqual({
    TCP: { "443": { HTTPS: true }, "8791": { TCPForward: apps } },
    Web: { [`${HOST}:443`]: { Handlers: { "/": { Proxy: web } } } },
  });
  expect(serveConfig("funnel", web, apps)).toMatchObject({ AllowFunnel: { [`${HOST}:443`]: true } });
  expect(Object.keys((serveConfig("funnel", web, apps) as { AllowFunnel: object }).AllowFunnel)).toEqual([`${HOST}:443`]);
  expect(serveConfig("off", web, apps)).toEqual({});
});

async function tailnetRig() {
  const tailnet = fakeTailnet(up);
  const r = rig([], { tailnet });
  await r.access.setTailscale("serve");
  const t = r.store.createTask({ model: "fake" });
  const app = async (id: string, name: string, port: number) => {
    await r.jobs.start(t, { id, command: "bun serve.ts", cwd: "." });
    return r.jobs.keep(id, { name, port });
  };
  await ensurePassword(r.store, join(r.dir, "pw"), "pw");
  const login = await r.api.request(`https://${CORTEX}/api/auth/login`, { method: "POST", headers: { host: CORTEX, "content-type": "application/json" }, body: JSON.stringify({ password: "pw" }) });
  const session = login.headers.get("set-cookie")!.split(";")[0]!;
  const call = (method: string, path: string) => r.api.request(`https://${CORTEX}/api${path}`, { method, headers: { host: CORTEX, cookie: session } });
  return { r, app, tailnet, session, call };
}

test("from Cortex's tailnet name, apps open at sslip.io for the sidecar's address, and a sign-in there reaches only that app", async () => {
  const { r, app, session, call } = await tailnetRig();
  await app("j_ts000001", "notes", 8000);
  await app("j_ts000002", "dash", 8001);
  const gw = (path: string, host: string, cookie?: string) => r.api.request(`http://x/api${path}`, { headers: { host, ...(cookie ? { cookie } : {}) } });

  const apps = await (await call("GET", "/apps")).json();
  expect(apps.map((a: { url: string }) => a.url).sort()).toEqual([`http://dash.${APPS}`, `http://notes.${APPS}`]);
  const { url } = await (await call("POST", "/apps/j_ts000001/open")).json();
  expect(url).toStartWith(`http://notes.${APPS}/__cortex/auth?token=`);
  const token = new URL(url).searchParams.get("token");
  // A link for one app does not sign in on another's name.
  expect((await gw(`/apps/exchange?token=${token}`, `dash.${APPS}`)).status).toBe(401);
  const { url: again } = await (await call("POST", "/apps/j_ts000001/open")).json();
  const res = await gw(`/apps/exchange?token=${new URL(again).searchParams.get("token")}`, `notes.${APPS}`);
  const cookie = res.headers.get("set-cookie")!;
  expect(cookie).toStartWith("cortex_app=");
  expect(cookie).not.toContain("Secure");
  const notes = cookie.split(";")[0]!;

  const ok = await gw("/apps/auth", `notes.${APPS}`, `${session}; ${notes}; theme=dark`);
  expect(ok.status).toBe(200);
  expect(ok.headers.get("x-upstream")).toBe("box:8000");
  expect(ok.headers.get("x-app-cookie")).toBe("theme=dark");
  expect((await gw("/apps/auth", `dash.${APPS}`, notes)).status).toBe(401);
  // Cortex is never served on an sslip.io name.
  expect((await r.api.request(`http://notes.${APPS}/api/auth`, { headers: { host: `notes.${APPS}`, cookie: session } })).status).toBe(421);
  // An app's page may not change anything in Cortex.
  const cross = await r.api.request(`https://${CORTEX}/api/apps/j_ts000002/open`, { method: "POST", headers: { host: CORTEX, cookie: session, origin: `http://notes.${APPS}` } });
  expect(cross.status).toBe(403);
  r.close();
});

test("with Tailscale off, the tailscale mode is unavailable and Open from the tailnet name says why", async () => {
  const { r, app, call } = await tailnetRig();
  await app("j_ts000001", "notes", 8000);
  const at = { url: `https://${CORTEX}`, proto: "https", host: CORTEX, port: "", kind: "name" } as const;
  expect((await r.access.state(at)).modes.at(-1)).toMatchObject({ mode: "tailscale", status: "active", example: `http://{app}.${APPS}` });
  await r.access.setTailscale("off");
  expect((await r.access.state(at)).modes.at(-1)).toMatchObject({ mode: "tailscale", status: "unavailable" });
  const res = await call("POST", "/apps/j_ts000001/open");
  expect(res.status).toBe(409);
  expect((await res.json()).error).toContain("Serve or Funnel");
  r.close();
});
