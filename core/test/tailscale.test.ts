// The Tailscale sidecar's state: a refused auth key and its reason, and Serve's first certificate.
import { expect, test } from "bun:test";
import { statusFrom } from "../src/adapters/tailscale/index.ts";
import { fakeTailnet } from "../src/adapters/fake/tailnet.ts";
import type { CortexAddress } from "@cortex/shared";
import { CertUnknown, type TailnetStatus } from "../src/ports/tailnet.ts";
import { rig } from "./helpers.ts";

const running: TailnetStatus = { status: "running", dnsName: "cortex.tail1.ts.net", authUrl: null, error: null, https: true, ipv4: "100.64.1.2" };
const here: CortexAddress = { url: "http://localhost:8791", proto: "http", host: "localhost", port: "8791", kind: "loopback" };
const settle = () => new Promise((r) => setTimeout(r, 0));

test("a refused auth key reads as refused with the login error, and a sign-in link clears it", () => {
  const health = ["Some other warning", "You are logged out. The last login error was: invalid key: unable to validate API key"];
  expect(statusFrom({ BackendState: "NeedsLogin", Health: health })).toEqual({
    status: "key-refused",
    dnsName: null,
    authUrl: null,
    error: "invalid key: unable to validate API key",
    https: false,
    ipv4: null,
  });
  expect(statusFrom({ BackendState: "NeedsLogin", Health: ["You are logged out."] }).status).toBe("needs-key");
  expect(statusFrom({ BackendState: "NeedsLogin", Health: health, AuthURL: "https://login.tailscale.com/a/x" })).toMatchObject({ status: "needs-key", authUrl: "https://login.tailscale.com/a/x" });
  expect(statusFrom({ BackendState: "Running", Self: { DNSName: "cortex.tail1.ts.net.", TailscaleIPs: ["fd7a:115c:a1e0::1", "100.64.1.2"] }, CertDomains: ["cortex.tail1.ts.net"] })).toEqual(running);
});

test("the refusal outlasts the sidecar restarting, until it runs", async () => {
  const tailnet = fakeTailnet({ status: "key-refused", dnsName: null, authUrl: null, error: "invalid key", https: false, ipv4: null });
  const r = rig([], { tailnet });
  expect((await r.access.refresh()).status).toBe("key-refused");
  tailnet.current = { status: "missing", dnsName: null, authUrl: null, error: null, https: false, ipv4: null };
  expect(await r.access.refresh()).toMatchObject({ status: "key-refused", error: "invalid key" });
  tailnet.current = running;
  expect((await r.access.refresh()).status).toBe("running");
  r.close();
});

test("Serve shows the certificate being issued until the sidecar has it", async () => {
  const tailnet = fakeTailnet(running);
  const r = rig([], { tailnet });
  await r.access.setTailscale("serve");
  const state = () => r.access.state(here).then((s) => s.tailscale);
  expect(await state()).toMatchObject({ status: "certificate", url: "https://cortex.tail1.ts.net" });
  expect(tailnet.certs.map((c) => c.domain)).toEqual(["cortex.tail1.ts.net"]);
  tailnet.certs[0]!.resolve();
  await settle();
  expect(await state()).toMatchObject({ status: "running", slowFirstVisit: false });
  expect(tailnet.certs).toHaveLength(1);
  r.close();
});

test("a sidecar that cannot say shows a slow-first-visit note for a while; a failed certificate is an error", async () => {
  let t = 1_000_000;
  const tailnet = fakeTailnet(running);
  const r = rig([], { tailnet, now: () => t });
  const state = () => r.access.state(here).then((s) => s.tailscale);
  await r.access.setTailscale("serve");
  await state();
  tailnet.certs[0]!.reject(new CertUnknown("cert access denied"));
  await settle();
  expect(await state()).toMatchObject({ status: "running", slowFirstVisit: true });
  t += 121_000;
  expect(await state()).toMatchObject({ status: "certificate" });
  tailnet.certs[1]!.reject(new Error("HTTPS is not enabled"));
  await settle();
  expect(await state()).toMatchObject({ status: "error", error: "HTTPS is not enabled" });
  tailnet.current = { ...running, https: false };
  expect((await state()).error).toContain("HTTPS certificates are off");
  r.close();
});
