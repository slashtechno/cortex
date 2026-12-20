// Where a port opens from the address the browser uses, and back: localhost, sslip.io for an address, the sidecar's address, or a site's apps template.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { appAt, cortexAddress, portUrl, readTemplate } from "../src/apps/index.ts";
import { readAccessEnv } from "../src/access/env.ts";
import { createAccess } from "../src/access/index.ts";
import { fakeTailnet } from "../src/adapters/fake/tailnet.ts";
import { createStore } from "../src/store/index.ts";
import { cleanup, tempDir } from "./helpers.ts";

const at = (host: string, proto: "http" | "https" = "http") => cortexAddress(host, proto)!;
const NONE = { sites: [] };
const TAILNET = { cortex: "cortex.tail1.ts.net", ip: "100.64.1.2" };
const sites = (url: string, apps?: string) => readAccessEnv({ CORTEX_URL: url, CORTEX_APPS_URL: apps }).sites;

test("each address kind derives a port's URL, and the name leads back to the same Cortex", () => {
  const cases: [string, "http" | "https", string, string][] = [
    ["localhost:8792", "http", "http://p8000.localhost:8792", "http://localhost:8792"],
    ["127.0.0.1:8792", "http", "http://p8000.localhost:8792", "http://localhost:8792"],
    ["192.0.2.10:8792", "http", "http://p8000.192-0-2-10.sslip.io:8792", "http://192.0.2.10:8792"],
    ["[2001:db8::1]:8792", "http", "http://p8000.2001-db8--1.sslip.io:8792", "http://[2001:db8::1]:8792"],
    ["198.51.100.7", "https", "https://p8000.198-51-100-7.sslip.io", "https://198.51.100.7"],
  ];
  for (const [host, proto, url, cortex] of cases) {
    expect(portUrl(at(host, proto), 8000, NONE)).toBe(url);
    expect(appAt(new URL(url).host, NONE, proto)).toEqual({ port: 8000, cortex, proto });
  }
  // A name with no site gives ports no address.
  expect(portUrl(at("cortex.example.com", "https"), 8000, NONE)).toBeNull();
});

test("a site's apps open under p<port>.<its name> by default, or under a one-name template beside it", () => {
  const deep = { sites: sites("https://cortex.example.com") };
  expect(portUrl(at("cortex.example.com", "https"), 8000, deep)).toBe("https://p8000.cortex.example.com");
  expect(appAt("p8000.cortex.example.com", deep)).toEqual({ port: 8000, cortex: "https://cortex.example.com", proto: "https" });
  const flat = { sites: sites("https://cortex.example.com", "https://p{port}-cortex.example.com") };
  expect(portUrl(at("cortex.example.com", "https"), 8000, flat)).toBe("https://p8000-cortex.example.com");
  expect(appAt("p8000-cortex.example.com", flat)).toEqual({ port: 8000, cortex: "https://cortex.example.com", proto: "https" });
  // Near misses name no port, so a foreign name sent here reads nothing.
  for (const host of [
    "p8000.cortex.example.com",
    "x8000-cortex.example.com",
    "p-cortex.example.com",
    "p08000-cortex.example.com",
    "p70000-cortex.example.com",
    "a.p8000-cortex.example.com",
    "p8000-cortex.example.com:444",
    "p8000-cortex.example.org",
  ])
    expect(appAt(host, flat)).toBeNull();
});

test("several sites each keep their own apps, and the sign-in for an app goes to its own site", () => {
  const two = { sites: sites("https://cortex.home.example.com https://cortex.example.org", "https://p{port}-cortex.example.org") };
  expect(portUrl(at("cortex.home.example.com", "https"), 8000, two)).toBe("https://p8000.cortex.home.example.com");
  expect(portUrl(at("cortex.example.org", "https"), 8000, two)).toBe("https://p8000-cortex.example.org");
  expect(appAt("p8000.cortex.home.example.com", two)?.cortex).toBe("https://cortex.home.example.com");
  expect(appAt("p8000-cortex.example.org", two)?.cortex).toBe("https://cortex.example.org");
});

test("a template needs {port} in its first name and a site it sits under; anything else is reported and left out", () => {
  expect(readTemplate("https://p{port}.cortex.example.com")).toMatchObject({ head: "p", tail: "", domain: "cortex.example.com" });
  for (const bad of [
    "https://cortex.example.com",
    "https://a.p{port}.example.com",
    "https://p{port}",
    "ftp://p{port}.example.com",
    "https://p{port}.example.com/path",
    "https://{port}{port}.example.com",
  ])
    expect(readTemplate(bad)).toBeNull();
  const r = readAccessEnv({ CORTEX_URL: "https://cortex.example.com nope cortex.1-2-3-4.sslip.io", CORTEX_APPS_URL: "https://p{port}.other.example", CORTEX_PROXY_USER: "me" });
  expect(r.sites.map((s) => s.url.origin)).toEqual(["https://cortex.example.com"]);
  expect(r.warnings).toHaveLength(4);
  expect(readAccessEnv({ CORTEX_PROXY: "cloudflared", CORTEX_PROXY_USER: "me" })).toMatchObject({ proxyUser: null, signInProxy: null });
  expect(r.proxyUser).toBeNull();
});

test("opened through Tailscale, ports use sslip.io for the sidecar's address on the app port, which leads back to its HTTPS name", () => {
  const o = { ...NONE, tailnet: TAILNET };
  expect(portUrl(at("cortex.tail1.ts.net", "https"), 8000, o)).toBe("http://p8000.100-64-1-2.sslip.io:8791");
  expect(appAt("p8000.100-64-1-2.sslip.io:8791", o)).toEqual({ port: 8000, cortex: "https://cortex.tail1.ts.net", proto: "http" });
  // Another port of the same address is that address's own Cortex.
  expect(appAt("p8000.100-64-1-2.sslip.io:8792", o)?.cortex).toBe("http://100.64.1.2:8792");
  // Serve and Funnel off: the app port is not forwarded.
  expect(portUrl(at("cortex.tail1.ts.net", "https"), 8000, { ...NONE, tailnet: { ...TAILNET, ip: null } })).toBeNull();
});

test("Access shows the form of an app's address for this browser", async () => {
  const dir = tempDir();
  const store = createStore(join(dir, "cortex.db"));
  const access = createAccess({ store, tailnet: fakeTailnet(), sites: sites("https://cortex.example.com", "https://p{port}-cortex.example.com") });
  expect((await access.state(at("cortex.example.com", "https"))).portUrl).toBe("https://p<port>-cortex.example.com");
  store.close();
  cleanup(dir);
});
