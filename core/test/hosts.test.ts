// Where a port opens from the address the browser uses: localhost, sslip.io for IPv4 and IPv6, the sidecar's address, or the owner's pattern.
import { expect, test } from "bun:test";
import { cortexAddress, patternError, portUrl } from "../src/apps/index.ts";

const at = (host: string, proto: "http" | "https" = "http") => cortexAddress(host, proto)!;
const PATTERN = "https://{app}.apps.example.com";
const NONE = { pattern: null };
const TAILNET = { cortex: "cortex.tail1.ts.net", ip: "100.64.1.2" };

test("each address kind derives a port's URL", () => {
  expect(portUrl(at("localhost:8792"), 8000, NONE)).toBe("http://p8000.localhost:8792");
  expect(portUrl(at("127.0.0.1:8792"), 8000, NONE)).toBe("http://p8000.localhost:8792");
  expect(portUrl(at("[::1]:8792"), 8000, NONE)).toBe("http://p8000.localhost:8792");
  expect(portUrl(at("192.0.2.10:8792"), 8000, NONE)).toBe("http://p8000.192-0-2-10.sslip.io:8792");
  expect(portUrl(at("[2001:db8::1]:8792"), 8000, NONE)).toBe("http://p8000.2001-db8--1.sslip.io:8792");
  expect(portUrl(at("198.51.100.7", "https"), 8000, NONE)).toBe("https://p8000.198-51-100-7.sslip.io");
  expect(portUrl(at("cortex.example.com", "https"), 8000, NONE)).toBeNull();
  expect(portUrl(at("cortex.example.com", "https"), 8000, { pattern: PATTERN })).toBe("https://p8000.apps.example.com");
  // A pattern does not replace the derived names when Cortex is open by address.
  expect(portUrl(at("192.0.2.10:8792"), 8000, { pattern: PATTERN })).toBe("http://p8000.192-0-2-10.sslip.io:8792");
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
  expect(patternError("http://{app}.192-0-2-10.sslip.io")).toContain("sslip.io");
});

test("opened through Tailscale, ports use sslip.io for the sidecar's address on the app port and need no pattern", () => {
  const o = { pattern: null, tailnet: TAILNET };
  expect(portUrl(at("cortex.tail1.ts.net", "https"), 8000, o)).toBe("http://p8000.100-64-1-2.sslip.io:8791");
  expect(portUrl(at("localhost:8791"), 8000, o)).toBe("http://p8000.localhost:8791");
  // Serve and Funnel off: the app port is not forwarded.
  expect(portUrl(at("cortex.tail1.ts.net", "https"), 8000, { pattern: null, tailnet: { ...TAILNET, ip: null } })).toBeNull();
});
