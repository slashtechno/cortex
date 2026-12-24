// Passkeys: adding one needs the password (and a code when two-factor is on); it then signs in alone, only on its own address, with a growing counter.
import { expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as OTPAuth from "otpauth";
import { rig, signIn } from "./helpers.ts";
import { softAuthenticator } from "./authenticator.ts";
import { deviceName } from "../src/auth/index.ts";

const ORIGIN = "http://localhost";
const codeFor = (secret: string) => new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) }).generate();

/** A signed-in rig whose calls carry the page's Origin, as a browser's would. */
async function setup(hosts?: string[]) {
  const r = rig([], hosts ? { hosts } : {});
  const signed = await signIn(r);
  const call = (method: string, path: string, body?: object) => signed(method, path, body);
  const anon = (path: string, body: object, host = "localhost") =>
    r.api.request(`http://${host}/api${path}`, { method: "POST", headers: { host, origin: `http://${host}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  const key = softAuthenticator();
  /** Adds the authenticator's passkey; `forge` changes what it signs. */
  const add = async (password = "pw", code?: string, forge: { origin?: string; rpId?: string } = {}) => {
    const opts = await call("POST", "/auth/passkeys/options", code ? { password, code } : { password });
    if (!opts.ok) return opts;
    const { id, options } = await opts.json();
    return call("POST", "/auth/passkeys", { id, response: key.create(options, { origin: forge.origin ?? ORIGIN, ...(forge.rpId ? { rpId: forge.rpId } : {}) }) });
  };
  const login = async (forge: { origin?: string; rpId?: string } = {}, host = "localhost") => {
    const { id, options } = await (await anon("/auth/passkey/options", {}, host)).json();
    return anon("/auth/passkey/login", { id, response: key.get(options, { origin: forge.origin ?? `http://${host}`, ...(forge.rpId ? { rpId: forge.rpId } : {}) }) }, host);
  };
  return { r, call, anon, key, add, login };
}

test("adding a passkey needs the password; it then signs in alone and removes the generated password file", async () => {
  const { r, call, add, login, anon } = await setup();
  await using _ = r;
  const wrong = await add("nope");
  expect(wrong.status).toBe(400);
  expect(await wrong.json()).toMatchObject({ field: "password" });
  const added = await add();
  expect(added.status).toBe(200);
  expect(await added.json()).toMatchObject({ rpId: "localhost", name: "Passkey", lastUsedAt: null });

  const authState = async (cookie?: string) => (await r.api.request("http://localhost/api/auth", { headers: { host: "localhost", ...(cookie ? { cookie } : {}) } })).json();
  expect(await authState()).toEqual({ signedIn: false, firstLogin: false });

  writeFileSync(join(r.dir, "initial-password"), "x\n");
  const ok = await login();
  expect(ok.status).toBe(204);
  const cookie = ok.headers.get("set-cookie")!;
  expect(cookie).toContain("HttpOnly");
  expect(await authState(cookie.split(";")[0])).toMatchObject({ signedIn: true });
  expect(existsSync(join(r.dir, "initial-password"))).toBe(false);
  const [listed] = await (await call("GET", "/auth/passkeys")).json();
  expect(listed.lastUsedAt).toBeNumber();

  // A challenge is used once.
  const { id, options } = await (await anon("/auth/passkey/options", {})).json();
  const answer = softAuthenticator().get(options, { origin: ORIGIN });
  expect((await anon("/auth/passkey/login", { id, response: answer })).status).toBe(401);
  expect((await anon("/auth/passkey/login", { id, response: answer })).status).toBe(401);
});

test("with two-factor on, adding a passkey needs a code too, and a passkey sign-in needs none", async () => {
  const { r, call, add, login } = await setup();
  await using _ = r;
  const t = await (await call("POST", "/auth/totp/setup", { password: "pw" })).json();
  await call("POST", "/auth/totp/enable", { code: codeFor(t.secret) });
  const noCode = await add("pw");
  expect(noCode.status).toBe(400);
  expect(await noCode.json()).toMatchObject({ field: "code" });
  expect((await add("pw", codeFor(t.secret))).status).toBe(200);
  expect((await login()).status).toBe(204);
  // About twenty real argon2 hashes, which take several seconds on a busy laptop.
}, 30_000);

test("a wrong origin or RP ID is refused, at registration and at sign-in", async () => {
  const { r, add, login } = await setup(["localhost", "cortex.example.ts.net"]);
  await using _ = r;
  expect((await add("pw", undefined, { origin: "http://evil.example" })).status).toBe(400);
  expect((await add("pw", undefined, { rpId: "evil.example" })).status).toBe(400);
  expect((await add()).status).toBe(200);
  expect((await login({ origin: "http://evil.example" })).status).toBe(401);
  expect((await login({ rpId: "evil.example" })).status).toBe(401);
  // Made on localhost, so it does not work on another address Cortex answers to.
  expect((await login({}, "cortex.example.ts.net")).status).toBe(401);
  expect((await login()).status).toBe(204);
});

test("over https on a tailnet name, the origin is https and the RP ID is the name", async () => {
  const { r, key } = await setup(["localhost", "cortex.example.ts.net"]);
  await using _ = r;
  const host = "cortex.example.ts.net";
  const origin = `https://${host}`;
  const signedIn = await r.api.request(`${origin}/api/auth/login`, {
    method: "POST",
    headers: { host, origin, "content-type": "application/json" },
    body: JSON.stringify({ password: "pw" }),
  });
  const session = signedIn.headers.get("set-cookie")!.split(";")[0]!;
  expect(session).toStartWith("__Host-cortex_session=");
  const post = (path: string, body: object, auth = true) =>
    r.api.request(`${origin}/api${path}`, { method: "POST", headers: { host, origin, "content-type": "application/json", ...(auth ? { cookie: session } : {}) }, body: JSON.stringify(body) });
  const reg = await (await post("/auth/passkeys/options", { password: "pw" })).json();
  expect(reg.options.rp.id).toBe(host);
  expect((await post("/auth/passkeys", { id: reg.id, response: key.create(reg.options, { origin }) })).status).toBe(200);
  const login = async (o: string) => {
    const c = await (await post("/auth/passkey/options", {}, false)).json();
    return post("/auth/passkey/login", { id: c.id, response: key.get(c.options, { origin: o }) }, false);
  };
  expect((await login(`http://${host}`)).status).toBe(401);
  expect((await login(origin)).status).toBe(204);
});

test("a counter that goes backwards is refused", async () => {
  const { r, key, add, login } = await setup();
  await using _ = r;
  await add();
  expect((await login()).status).toBe(204);
  expect((await login()).status).toBe(204);
  key.setCounter(0);
  expect((await login()).status).toBe(401);
});

test("an IP address cannot use passkeys", async () => {
  const { r, anon } = await setup();
  await using _ = r;
  const res = await anon("/auth/passkey/options", {}, "192.168.1.5");
  expect(res.status).toBe(400);
});

test("failed passkey sign-ins count toward the lockout", async () => {
  const { r, add, login } = await setup();
  await using _ = r;
  await add();
  for (let i = 0; i < 5; i++) expect((await login({ origin: "http://evil.example" })).status).toBe(401);
  expect((await login()).status).toBe(429);
});

test("rename needs a name; removal needs the password", async () => {
  const { r, call, add, login } = await setup();
  await using _ = r;
  const { id } = await (await add()).json();
  expect((await call("PATCH", `/auth/passkeys/${id}`, { name: " " })).status).toBe(400);
  expect((await call("PATCH", `/auth/passkeys/${id}`, { name: "Laptop" })).status).toBe(204);
  expect((await (await call("GET", "/auth/passkeys")).json())[0].name).toBe("Laptop");
  const wrong = await call("DELETE", `/auth/passkeys/${id}`, { password: "nope" });
  expect(wrong.status).toBe(400);
  expect(await wrong.json()).toMatchObject({ field: "password" });
  expect((await call("DELETE", `/auth/passkeys/${id}`, { password: "pw" })).status).toBe(204);
  expect(await (await call("GET", "/auth/passkeys")).json()).toEqual([]);
  expect((await login()).status).toBe(401);
});

test("a passkey is named after the browser and system", () => {
  const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
  const iphoneChrome = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0 Mobile/15E148 Safari/604.1";
  const edge = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 Edg/130.0";
  const ipad = "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
  const android = "Mozilla/5.0 (Android 14; Mobile; rv:131.0) Gecko/131.0 Firefox/131.0";
  const linux = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
  expect([mac, iphoneChrome, edge, ipad, android, linux, "curl/8.7.1", ""].map(deviceName)).toEqual([
    "Safari on macOS",
    "Chrome on iPhone",
    "Edge on Windows",
    "Safari on iPad",
    "Firefox on Android",
    "Chrome on Linux",
    "Passkey",
    "Passkey",
  ]);
});

test("changing the password keeps passkeys", async () => {
  const { r, call, add, login } = await setup();
  await using _ = r;
  await add();
  expect((await call("POST", "/auth/password", { current: "pw", password: "new" })).status).toBe(204);
  expect((await login()).status).toBe(204);
});
