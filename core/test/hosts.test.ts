// App hostnames from the address the browser uses: localhost, sslip.io for IPv4 and IPv6, and the owner's pattern; same-site is flagged.
import { expect, test } from "bun:test";
import { appNameOf, appUrl, cortexAddress, hostModes, patternError, sameSite } from "../src/apps/index.ts";

const at = (host: string, proto: "http" | "https" = "http") => cortexAddress(host, proto)!;
const PATTERN = "https://{app}.apps.example.com";

test("each address kind derives its app URL", () => {
  expect(appUrl(at("localhost:8792"), "notes", null)).toBe("http://notes.localhost:8792");
  expect(appUrl(at("127.0.0.1:8792"), "notes", null)).toBe("http://notes.localhost:8792");
  expect(appUrl(at("[::1]:8792"), "notes", null)).toBe("http://notes.localhost:8792");
  expect(appUrl(at("192.0.2.10:8792"), "notes", null)).toBe("http://notes.192-0-2-10.sslip.io:8792");
  expect(appUrl(at("[2001:db8::1]:8792"), "notes", null)).toBe("http://notes.2001-db8--1.sslip.io:8792");
  expect(appUrl(at("198.51.100.7", "https"), "notes", null)).toBe("https://notes.198-51-100-7.sslip.io");
  expect(appUrl(at("cortex.example.com", "https"), "notes", null)).toBeNull();
  expect(appUrl(at("cortex.example.com", "https"), "notes", PATTERN)).toBe("https://notes.apps.example.com");
  // A pattern does not replace the derived names when Cortex is open by address.
  expect(appUrl(at("192.0.2.10:8792"), "notes", PATTERN)).toBe("http://notes.192-0-2-10.sslip.io:8792");
});

test("an address is described with its kind and URL, IPv6 bracketed", () => {
  expect(at("[2001:db8::1]:8792")).toEqual({ url: "http://[2001:db8::1]:8792", proto: "http", host: "2001:db8::1", port: "8792", kind: "ip" });
  expect(at("Cortex.Example.com", "https")).toMatchObject({ url: "https://cortex.example.com", kind: "name", port: "" });
  expect(cortexAddress("bad host", "http")).toBeNull();
});

test("an app is found from its host in every form, and nothing else is one", () => {
  expect(appNameOf("notes.localhost:8792", null)).toBe("notes");
  expect(appNameOf("notes.192-0-2-10.sslip.io:8792", null)).toBe("notes");
  expect(appNameOf("notes.2001-db8--1.sslip.io", null)).toBe("notes");
  expect(appNameOf("notes.apps.example.com", PATTERN)).toBe("notes");
  expect(appNameOf("notes.apps.example.com", null)).toBeNull();
  expect(appNameOf("a.b.apps.example.com", PATTERN)).toBeNull();
  expect(appNameOf("localhost:8792", PATTERN)).toBeNull();
  expect(appNameOf("192.0.2.10", PATTERN)).toBeNull();
  expect(appNameOf("cortex.example.com", PATTERN)).toBeNull();
});

test("a pattern is an origin with {app} as its first label, never matching where Cortex is served", () => {
  expect(patternError(PATTERN)).toBeNull();
  expect(patternError("https://{app}.apps.example.com:8443")).toBeNull();
  expect(patternError("https://apps.example.com")).toContain("{app}");
  expect(patternError("https://x-{app}.example.com")).toContain("first part");
  expect(patternError("https://{app}.example.com/path")).toContain("origin only");
  expect(patternError("ftp://{app}.example.com")).toContain("http");
  expect(patternError("http://{app}.192-0-2-10.sslip.io")).toContain("sslip.io");
  expect(patternError("https://{app}.example.com", ["cortex.example.com"])).toContain("cortex.example.com");
});

test("same-site errs toward warning; localhost and sslip.io names are other sites than Cortex", () => {
  expect(sameSite("cortex.example.com", "notes.apps.example.com")).toBe(true);
  expect(sameSite("cortex.example.com", "notes.example.net")).toBe(false);
  expect(sameSite("localhost", "notes.localhost")).toBe(false);
  expect(sameSite("192.0.2.10", "notes.192-0-2-10.sslip.io")).toBe(false);
});

test("modes report which one is active from this address", () => {
  const ip = hostModes(at("192.0.2.10:8792"), null);
  expect(ip.map((m) => [m.mode, m.status])).toEqual([
    ["localhost", "available"],
    ["sslip", "active"],
    ["pattern", "available"],
    ["tailscale", "unavailable"],
  ]);
  expect(ip[1]!.example).toBe("http://{app}.192-0-2-10.sslip.io:8792");
  expect(hostModes(at("cortex.example.com", "https"), null).map((m) => m.status)).toEqual(["available", "available", "unavailable", "unavailable"]);
  expect(hostModes(at("cortex.example.com", "https"), PATTERN)[2]).toMatchObject({ status: "active", example: PATTERN });
});

test("opened through Tailscale, apps use the apps sidecar and need no pattern", () => {
  const tailnet = { cortex: "cortex.tail1.ts.net", apps: "cortex-apps.tail1.ts.net" };
  const modes = hostModes(at("cortex.tail1.ts.net", "https"), null, tailnet);
  expect(modes.map((m) => [m.mode, m.status])).toEqual([
    ["localhost", "available"],
    ["sslip", "available"],
    ["pattern", "available"],
    ["tailscale", "active"],
  ]);
  expect(modes[3]!.example).toBe("https://cortex-apps.tail1.ts.net:{port}");
  expect(hostModes(at("localhost:8791"), null, tailnet)[3]!.status).toBe("available");
});
