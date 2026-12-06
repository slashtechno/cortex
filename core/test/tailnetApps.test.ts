// Ports over Tailscale: the sidecar forwards one tailnet-only port to the gateway's ports listener, and each opens at an sslip.io name for the sidecar's address.
import { expect, test } from "bun:test";
import { serveConfig } from "../src/adapters/tailscale/index.ts";
import { fakeTailnet } from "../src/adapters/fake/tailnet.ts";
import type { TailnetStatus } from "../src/ports/tailnet.ts";
import { join } from "node:path";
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
  const call = (method: string, path: string, headers: Record<string, string> = {}) =>
    r.api.request(`https://${CORTEX}/api${path}`, { method, headers: { host: CORTEX, cookie: session, ...headers } });
  return { r, app, session, call };
}

test("from Cortex's tailnet name, apps open at sslip.io for the sidecar's address, where Cortex is never served", async () => {
  const { r, app, session, call } = await tailnetRig();
  await app("j_ts000001", "notes", 8000);
  await app("j_ts000002", "dash", 8001);
  const apps = await (await call("GET", "/apps")).json();
  expect(apps.map((a: { url: string }) => a.url).sort()).toEqual([`http://p8000.${APPS}`, `http://p8001.${APPS}`]);
  expect((await r.api.request(`http://p8000.${APPS}/api/auth`, { headers: { host: `p8000.${APPS}`, cookie: session } })).status).toBe(421);
  // An app's page may not change anything in Cortex.
  expect((await call("POST", "/apps/j_ts000002/stop", { origin: `http://p8000.${APPS}` })).status).toBe(403);
  r.close();
});

test("with Tailscale off, the tailnet name gives ports no address", async () => {
  const { r, app, call } = await tailnetRig();
  await app("j_ts000001", "notes", 8000);
  const at = { url: `https://${CORTEX}`, proto: "https", host: CORTEX, port: "", kind: "name" } as const;
  expect((await r.access.state(at)).portUrl).toBe(`http://p<port>.${APPS}`);
  await r.access.setTailscale("off");
  expect((await r.access.state(at)).portUrl).toBeNull();
  expect(await (await call("GET", "/apps")).json()).toMatchObject([{ name: "notes", url: null }]);
  r.close();
});
