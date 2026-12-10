// The Tailscale sidecar's state: a refused auth key and its reason, and Serve's certificate asked for early.
import { expect, test } from "bun:test";
import { statusFrom } from "../src/adapters/tailscale/index.ts";
import { fakeTailnet } from "../src/adapters/fake/tailnet.ts";
import type { CortexAddress } from "@cortex/shared";
import type { TailnetStatus } from "../src/ports/tailnet.ts";
import { rig } from "./helpers.ts";

const running: TailnetStatus = { status: "running", dnsName: "cortex.tail1.ts.net", authUrl: null, error: null, https: true, ipv4: "100.64.1.2" };
const here: CortexAddress = { url: "http://localhost:8791", proto: "http", host: "localhost", port: "8791", kind: "loopback" };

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

test("turning Serve on asks the sidecar for the certificate early, and it shows as running", async () => {
  const tailnet = fakeTailnet(running);
  const r = rig([], { tailnet });
  await r.access.setTailscale("serve");
  expect(tailnet.certs.map((c) => c.domain)).toEqual(["cortex.tail1.ts.net"]);
  const state = () => r.access.state(here).then((s) => s.tailscale);
  expect(await state()).toMatchObject({ status: "running", url: "https://cortex.tail1.ts.net" });
  tailnet.current = { ...running, https: false };
  expect((await state()).error).toContain("HTTPS certificates are off");
  r.close();
});
