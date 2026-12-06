// Apps over Tailscale: the sidecar forwards one tailnet-only port to the gateway's apps listener, and apps open at sslip.io names for its address.
import { expect, test } from "bun:test";
import { serveConfig } from "../src/adapters/tailscale/index.ts";
import { fakeTailnet } from "../src/adapters/fake/tailnet.ts";
import type { TailnetStatus } from "../src/ports/tailnet.ts";
import { browser, rig } from "./helpers.ts";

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
  const b = browser(r, `https://${CORTEX}`);
  await b.signIn();
  const session = `__Host-cortex_session=${b.cookies(CORTEX)["__Host-cortex_session"]}`;
  const call = (method: string, path: string, headers: Record<string, string> = {}) =>
    r.api.request(`https://${CORTEX}/api${path}`, { method, headers: { host: CORTEX, cookie: session, ...headers } });
  return { r, app, tailnet, session, call, b };
}

test("from Cortex's tailnet name, apps open at sslip.io for the sidecar's address, and a sign-in there reaches only that app", async () => {
  const { r, app, session, call, b } = await tailnetRig();
  await app("j_ts000001", "notes", 8000);
  await app("j_ts000002", "dash", 8001);
  const gw = (path: string, host: string, cookie?: string) => r.api.request(`http://x/api${path}`, { headers: { host, ...(cookie ? { cookie } : {}) } });

  const apps = await (await call("GET", "/apps")).json();
  expect(apps.map((a: { url: string }) => a.url).sort()).toEqual([`http://dash.${APPS}`, `http://notes.${APPS}`]);
  // The plain HTTP address signs in at Cortex's HTTPS name and comes back.
  const landed = await b.visit(`http://notes.${APPS}/`);
  expect(landed).toMatchObject({ url: `http://notes.${APPS}/`, status: 200 });
  expect(landed.hops.map((h) => new URL(h.url).origin)).toEqual([`http://notes.${APPS}`, `https://${CORTEX}`, `http://notes.${APPS}`]);
  const cookie = landed.hops[2]!.res.headers.get("set-cookie")!;
  expect(cookie).toStartWith("cortex_app=");
  expect(cookie).not.toContain("Secure");
  const notes = cookie.split(";")[0]!;
  // A code for one app does not sign in on another's name.
  const code = new URL((await call("GET", "/apps/open?app=notes&next=/")).headers.get("location")!).searchParams.get("code");
  expect((await gw(`/apps/exchange?code=${code}`, `dash.${APPS}`)).headers.get("set-cookie")).toBeNull();

  const ok = await gw("/apps/auth", `notes.${APPS}`, `${session}; ${notes}; theme=dark`);
  expect(ok.status).toBe(200);
  expect(ok.headers.get("x-upstream")).toBe("box:8000");
  expect(ok.headers.get("x-app-cookie")).toBe("theme=dark");
  expect((await gw("/apps/auth", `dash.${APPS}`, notes)).status).toBe(302);
  // Cortex is never served on an sslip.io name.
  expect((await r.api.request(`http://notes.${APPS}/api/auth`, { headers: { host: `notes.${APPS}`, cookie: session } })).status).toBe(421);
  // An app's page may not change anything in Cortex.
  expect((await call("POST", "/apps/j_ts000002/stop", { origin: `http://notes.${APPS}` })).status).toBe(403);
  r.close();
});

test("with Tailscale off, the tailnet name gives apps no address", async () => {
  const { r, app, call } = await tailnetRig();
  await app("j_ts000001", "notes", 8000);
  const at = { url: `https://${CORTEX}`, proto: "https", host: CORTEX, port: "", kind: "name" } as const;
  expect((await r.access.state(at)).appUrl).toBe(`http://{app}.${APPS}`);
  await r.access.setTailscale("off");
  expect((await r.access.state(at)).appUrl).toBeNull();
  expect(await (await call("GET", "/apps")).json()).toMatchObject([{ name: "notes", url: null }]);
  expect((await call("GET", "/apps/open?app=notes&next=/")).status).toBe(409);
  r.close();
});
