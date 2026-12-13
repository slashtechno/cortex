// Two-factor: setup needs the password, a code turns it on and returns recovery codes, sign-in then needs a code or a spent-once recovery code.
import { expect, test } from "bun:test";
import * as OTPAuth from "otpauth";
import { adminRoutes } from "../src/http/index.ts";
import { rig, signIn } from "./helpers.ts";

const codeFor = (secret: string, at = Date.now()) => new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) }).generate({ timestamp: at });

test("setup, enable, sign in with a code or a recovery code once, and disable with the password and a code", async () => {
  const r = rig([]);
  const call = await signIn(r);
  const login = (body: object) => r.api.request("http://localhost/api/auth/login", { method: "POST", headers: { host: "localhost", "content-type": "application/json" }, body: JSON.stringify(body) });

  expect(await (await call("GET", "/auth/totp")).json()).toEqual({ enabled: false, recoveryLeft: 0 });
  const wrong = await call("POST", "/auth/totp/setup", { password: "nope" });
  expect(wrong.status).toBe(400);
  expect(await wrong.json()).toMatchObject({ field: "password" });
  const setup = await (await call("POST", "/auth/totp/setup", { password: "pw" })).json();
  expect(setup.uri).toStartWith("otpauth://totp/Cortex:owner?");
  expect(r.store.home().totpSecret).not.toContain(setup.secret);

  expect((await call("POST", "/auth/totp/enable", { code: "000000" })).status).toBe(400);
  const { codes } = await (await call("POST", "/auth/totp/enable", { code: codeFor(setup.secret) })).json();
  expect(codes).toHaveLength(8);
  expect(codes[0]).toMatch(/^[0-9a-f]{5}-[0-9a-f]{5}$/);
  expect(r.store.home().recoveryCodes).not.toContain(codes[0]);

  const noCode = await login({ password: "pw" });
  expect(noCode.status).toBe(401);
  expect(await noCode.json()).toMatchObject({ field: "code" });
  expect((await login({ password: "pw", code: "123456" })).status).toBe(401);
  expect((await login({ password: "wrong", code: codeFor(setup.secret) })).status).toBe(401);
  expect((await login({ password: "pw", code: codeFor(setup.secret) })).status).toBe(204);
  expect((await login({ password: "pw", code: codes[0].toUpperCase().replace("-", " ") })).status).toBe(204);
  expect((await login({ password: "pw", code: codes[0] })).status).toBe(401);
  expect(await (await call("GET", "/auth/totp")).json()).toEqual({ enabled: true, recoveryLeft: 7 });

  expect((await call("POST", "/auth/totp/disable", { password: "pw", code: "" })).status).toBe(400);
  expect((await call("POST", "/auth/totp/disable", { password: "pw", code: codeFor(setup.secret) })).status).toBe(204);
  expect((await login({ password: "pw" })).status).toBe(204);
  r.close();
  // About twenty real argon2 hashes, which take several seconds on a busy laptop.
}, 30_000);

test("Funnel needs two-factor, and two-factor cannot be turned off while Funnel is on", async () => {
  const r = rig([]);
  const call = await signIn(r);
  expect((await call("PUT", "/access/tailscale", { mode: "funnel" })).status).toBe(409);
  const setup = await (await call("POST", "/auth/totp/setup", { password: "pw" })).json();
  await call("POST", "/auth/totp/enable", { code: codeFor(setup.secret) });
  expect((await call("PUT", "/access/tailscale", { mode: "funnel" })).status).toBe(200);
  expect(r.tailnet.written).toEqual(["funnel"]);
  expect((await call("POST", "/auth/totp/disable", { password: "pw", code: codeFor(setup.secret) })).status).toBe(409);
  r.close();
});

test("new recovery codes need the password and a code, and replace the old ones", async () => {
  const r = rig([]);
  const call = await signIn(r);
  const setup = await (await call("POST", "/auth/totp/setup", { password: "pw" })).json();
  const { codes: old } = await (await call("POST", "/auth/totp/enable", { code: codeFor(setup.secret) })).json();
  expect((await call("POST", "/auth/totp/codes", { password: "nope", code: codeFor(setup.secret) })).status).toBe(400);
  const { codes } = await (await call("POST", "/auth/totp/codes", { password: "pw", code: old[0] })).json();
  expect(codes).toHaveLength(8);
  expect(await r.totp.verify(old[1])).toBe(false);
  expect(await r.totp.verify(codes[0])).toBe(true);
  expect(r.totp.state().recoveryLeft).toBe(7);
  r.close();
  // About twenty real argon2 hashes, which take several seconds on a busy laptop.
}, 30_000);

test("the terminal's two-factor off also drops Funnel to Serve and rewrites the sidecar config", async () => {
  const r = rig([]);
  const call = await signIn(r);
  const setup = await (await call("POST", "/auth/totp/setup", { password: "pw" })).json();
  await call("POST", "/auth/totp/enable", { code: codeFor(setup.secret) });
  await call("PUT", "/access/tailscale", { mode: "funnel" });
  const admin = adminRoutes({ store: r.store, passwordFile: "/nonexistent", applyTailscale: () => r.access.boot() });
  expect(await (await admin.request("http://core/two-factor/off", { method: "POST" })).json()).toEqual({ funnel: true });
  expect(r.totp.enabled()).toBe(false);
  expect(r.store.home().tailscaleMode).toBe("serve");
  expect(r.tailnet.written.at(-1)).toBe("serve");
  r.close();
});
