// Where a port opens from the address the browser uses: localhost, sslip.io for IPv4 and IPv6, the sidecar's address, or the owner's pattern.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { cortexAddress, patternError, patternFor, portUrl } from "../src/apps/index.ts";
import { createAccess } from "../src/access/index.ts";
import { fakeTailnet } from "../src/adapters/fake/tailnet.ts";
import { createStore } from "../src/store/index.ts";
import { cleanup, tempDir } from "./helpers.ts";

const at = (host: string, proto: "http" | "https" = "http") => cortexAddress(host, proto)!;
const PATTERN = "https://{app}.apps.example.com";
const NONE = { ipDns: "sslip.io", pattern: null };
const TAILNET = { cortex: "cortex.tail1.ts.net", ip: "100.64.1.2" };

test("each address kind derives a port's URL", () => {
  expect(portUrl(at("localhost:8792"), 8000, NONE)).toBe("http://p8000.localhost:8792");
  expect(portUrl(at("127.0.0.1:8792"), 8000, NONE)).toBe("http://p8000.localhost:8792");
  expect(portUrl(at("[::1]:8792"), 8000, NONE)).toBe("http://p8000.localhost:8792");
  expect(portUrl(at("192.0.2.10:8792"), 8000, NONE)).toBe("http://p8000.192-0-2-10.sslip.io:8792");
  expect(portUrl(at("[2001:db8::1]:8792"), 8000, NONE)).toBe("http://p8000.2001-db8--1.sslip.io:8792");
  expect(portUrl(at("198.51.100.7", "https"), 8000, NONE)).toBe("https://p8000.198-51-100-7.sslip.io");
  expect(portUrl(at("cortex.example.com", "https"), 8000, NONE)).toBeNull();
  expect(portUrl(at("cortex.example.com", "https"), 8000, { ...NONE, pattern: PATTERN })).toBe("https://p8000.apps.example.com");
  // A pattern does not replace the derived names when Cortex is open by address.
  expect(portUrl(at("192.0.2.10:8792"), 8000, { ...NONE, pattern: PATTERN })).toBe("http://p8000.192-0-2-10.sslip.io:8792");
});

test("an address is described with its kind and URL, IPv6 bracketed", () => {
  expect(at("[2001:db8::1]:8792")).toEqual({ url: "http://[2001:db8::1]:8792", proto: "http", host: "2001:db8::1", port: "8792", kind: "ip" });
  expect(at("Cortex.Example.com", "https")).toMatchObject({ url: "https://cortex.example.com", kind: "name", port: "" });
  expect(cortexAddress("bad host", "http")).toBeNull();
});

test("a pattern is an origin with {app} as its first label", () => {
  expect(patternError(PATTERN)).toBeNull();
  expect(patternError("https://{app}.apps.example.com:8443")).toBeNull();
  expect(patternError("https://apps.example.com")).toContain("{app}");
  expect(patternError("https://x-{app}.example.com")).toContain("first part");
  expect(patternError("https://{app}.example.com/path")).toContain("origin only");
  expect(patternError("ftp://{app}.example.com")).toContain("http");
});

test("opened through Tailscale, ports use sslip.io for the sidecar's address on the app port and need no pattern", () => {
  const o = { ...NONE, tailnet: TAILNET };
  expect(portUrl(at("cortex.tail1.ts.net", "https"), 8000, o)).toBe("http://p8000.100-64-1-2.sslip.io:8791");
  expect(portUrl(at("localhost:8791"), 8000, o)).toBe("http://p8000.localhost:8791");
  // Serve and Funnel off: the app port is not forwarded.
  expect(portUrl(at("cortex.tail1.ts.net", "https"), 8000, { ...NONE, tailnet: { ...TAILNET, ip: null } })).toBeNull();
});

test("CORTEX_URL's pattern applies until the owner saves one, and removing the saved one goes back to it", async () => {
  const dir = tempDir();
  const store = createStore(join(dir, "cortex.db"));
  const access = createAccess({ store, tailnet: fakeTailnet(), ipDns: "sslip.io", defaultPattern: "https://{app}.cortex.example.com" });
  const cortex = at("cortex.example.com", "https");
  expect(access.pattern()).toBe("https://{app}.cortex.example.com");
  expect(await access.state(cortex)).toMatchObject({ pattern: null, defaultPattern: "https://{app}.cortex.example.com", portUrl: "https://p<port>.cortex.example.com" });
  access.setPattern(PATTERN);
  expect((await access.state(cortex)).portUrl).toBe("https://p<port>.apps.example.com");
  access.setPattern(null);
  expect(access.pattern()).toBe("https://{app}.cortex.example.com");
  store.close();
  cleanup(dir);
});

test("a site address gives apps p<port> under its name, and an IP address gives no pattern", () => {
  expect(patternFor(new URL("https://cortex.example.com"))).toBe("https://{app}.cortex.example.com");
  expect(patternFor(new URL("http://cortex.lan:8791"))).toBe("http://{app}.cortex.lan:8791");
  expect(patternFor(new URL("http://192.0.2.10:8791"))).toBeNull();
  expect(patternFor(new URL("http://[2001:db8::1]:8791"))).toBeNull();
});
