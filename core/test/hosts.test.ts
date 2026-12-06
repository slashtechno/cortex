// App hostnames from the address the browser uses: localhost, sslip.io for IPv4 and IPv6, and the owner's pattern; same-site is flagged.
import { expect, test } from "bun:test";
import { appNameOf, appUrl, cortexAddress, cortexUrlOf, patternError, sameSite } from "../src/apps/index.ts";

const at = (host: string, proto: "http" | "https" = "http") => cortexAddress(host, proto)!;
const PATTERN = "https://{app}.apps.example.com";
const NONE = { pattern: null };
const TAILNET = { cortex: "cortex.tail1.ts.net", ip: "100.64.1.2" };

test("each address kind derives its app URL", () => {
  expect(appUrl(at("localhost:8792"), "notes", NONE)).toBe("http://notes.localhost:8792");
  expect(appUrl(at("127.0.0.1:8792"), "notes", NONE)).toBe("http://notes.localhost:8792");
  expect(appUrl(at("[::1]:8792"), "notes", NONE)).toBe("http://notes.localhost:8792");
  expect(appUrl(at("192.0.2.10:8792"), "notes", NONE)).toBe("http://notes.192-0-2-10.sslip.io:8792");
  expect(appUrl(at("[2001:db8::1]:8792"), "notes", NONE)).toBe("http://notes.2001-db8--1.sslip.io:8792");
  expect(appUrl(at("198.51.100.7", "https"), "notes", NONE)).toBe("https://notes.198-51-100-7.sslip.io");
  expect(appUrl(at("cortex.example.com", "https"), "notes", NONE)).toBeNull();
  expect(appUrl(at("cortex.example.com", "https"), "notes", { pattern: PATTERN })).toBe("https://notes.apps.example.com");
  // A pattern does not replace the derived names when Cortex is open by address.
  expect(appUrl(at("192.0.2.10:8792"), "notes", { pattern: PATTERN })).toBe("http://notes.192-0-2-10.sslip.io:8792");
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

test("opened through Tailscale, apps use sslip.io for the sidecar's address on the app port and need no pattern", () => {
  const o = { pattern: null, tailnet: TAILNET };
  expect(appUrl(at("cortex.tail1.ts.net", "https"), "notes", o)).toBe("http://notes.100-64-1-2.sslip.io:8791");
  expect(appUrl(at("localhost:8791"), "notes", o)).toBe("http://notes.localhost:8791");
  // Serve and Funnel off: the app port is not forwarded.
  expect(appUrl(at("cortex.tail1.ts.net", "https"), "notes", { pattern: null, tailnet: { ...TAILNET, ip: null } })).toBeNull();
});

test("an app's host leads back to the Cortex address it opens from", () => {
  const o = { pattern: PATTERN, tailnet: TAILNET, cortexHosts: ["localhost", "127.0.0.1", "cortex.example.com", "other.example.com"] };
  for (const [cortex, proto] of [
    ["localhost:8791", "http"],
    ["192.0.2.10:8791", "http"],
    ["[2001:db8::1]:8791", "http"],
    ["198.51.100.7", "https"],
    ["cortex.tail1.ts.net", "https"],
    ["cortex.example.com", "https"],
  ] as const) {
    const app = new URL(appUrl(at(cortex, proto), "notes", o)!);
    expect(cortexUrlOf(app.host, app.protocol === "https:" ? "https" : "http", o)).toBe(at(cortex, proto).url);
  }
  // A pattern's port is Cortex's too, and without a name for Cortex there is nowhere to send the browser.
  expect(cortexUrlOf("notes.apps.example.com:8443", "http", { ...o, pattern: "https://{app}.apps.example.com:8443" })).toBe("https://cortex.example.com:8443");
  expect(cortexUrlOf("notes.apps.example.com", "https", { pattern: PATTERN, cortexHosts: ["localhost"] })).toBeNull();
  expect(cortexUrlOf("notes.example.net", "https", o)).toBeNull();
  expect(cortexUrlOf("notes.not-an-address.sslip.io", "http", o)).toBeNull();
});
