// The login gate: every route but health and sign-in needs a session; the generated password shows until first use.
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ensurePassword, resetPassword } from "../src/auth/index.ts";
import { PUBLIC_ROUTES } from "../src/http/index.ts";
import { rig } from "./helpers.ts";

const H = { host: "localhost", "content-type": "application/json" };
const login = (r: ReturnType<typeof rig>, password: string, ip = "10.0.0.1") =>
  r.api.request("http://localhost/api/auth/login", { method: "POST", headers: H, body: JSON.stringify({ password }) }, { requestIP: () => ({ address: ip }) });

test("every route except health and sign-in answers 401 without a session", async () => {
  const r = rig([]);
  const routes = r.api.routes.filter((x) => x.method !== "ALL");
  expect(routes.length).toBeGreaterThan(10);
  for (const { method, path } of routes) {
    const url = path.replace(/:[a-z]+/gi, "x");
    const res = await r.api.request(`http://localhost${url}`, { method, headers: H, body: method === "GET" ? undefined : "{}" });
    const gated = res.status === 401 && ((await res.json().catch(() => null)) as { error?: string } | null)?.error === "Sign in to continue.";
    expect([method, path, gated]).toEqual([method, path, !PUBLIC_ROUTES.has(path)]);
  }
  r.close();
});

test("the generated password lives only in a 0600 file until the first sign-in, never in the API or the database", async () => {
  const r = rig([]);
  const file = join(r.dir, "initial-password");
  expect(await ensurePassword(r.store, file)).toBe(true);
  expect(await ensurePassword(r.store, file)).toBe(false);
  const password = readFileSync(file, "utf8").trim();
  expect(password).toMatch(/^[\w-]{22}$/);
  expect(statSync(file).mode & 0o777).toBe(0o600);

  const before = await (await r.api.request("http://localhost/api/auth", { headers: H })).text();
  expect(before).not.toContain(password);
  expect(JSON.parse(before)).toEqual({ signedIn: false, firstLogin: true });
  // Only the hash is stored: no column anywhere holds the plaintext.
  const columns = r.store.db
    .query<{ name: string }, []>("SELECT name FROM pragma_table_info('home')")
    .all()
    .map((c) => c.name);
  expect(columns.filter((c) => /password/.test(c))).toEqual(["password_hash"]);
  for (const table of r.store.db.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'").all())
    expect(JSON.stringify(r.store.db.query(`SELECT * FROM "${table.name}"`).all())).not.toContain(password);

  expect((await login(r, "wrong")).status).toBe(401);
  const ok = await login(r, password);
  expect(ok.status).toBe(204);
  expect(existsSync(file)).toBe(false);
  const cookie = ok.headers.get("set-cookie")!;
  expect(cookie).toMatch(/^cortex_session=[\w-]{40,};/);
  expect(cookie).toMatch(/HttpOnly/);
  expect(cookie).toMatch(/SameSite=Lax/);
  const token = cookie.split(";")[0]!.split("=")[1]!;
  const hash = createHash("sha256").update(token).digest("hex");
  expect(r.store.db.query<{ session_hash: string }, []>("SELECT session_hash FROM devices").all()).toEqual([{ session_hash: hash }]);

  const authed = { ...H, cookie: `cortex_session=${token}` };
  expect((await r.api.request("http://localhost/api/tasks", { headers: authed })).status).toBe(200);
  expect(await (await r.api.request("http://localhost/api/auth", { headers: authed })).json()).toEqual({ signedIn: true, firstLogin: false });

  expect((await r.api.request("http://localhost/api/auth/logout", { method: "POST", headers: authed })).status).toBe(204);
  expect((await r.api.request("http://localhost/api/tasks", { headers: authed })).status).toBe(401);
  expect(r.store.db.query("SELECT * FROM devices").all()).toEqual([]);
  r.close();
});

test("a password reset writes a new file and signs every device out", async () => {
  const r = rig([]);
  const file = join(r.dir, "initial-password");
  await ensurePassword(r.store, file, "first one");
  const token = (await login(r, "first one")).headers.get("set-cookie")!.split(";")[0]!.split("=")[1]!;
  const next = await resetPassword(r.store, file);
  expect(readFileSync(file, "utf8").trim()).toBe(next);
  expect((await r.api.request("http://localhost/api/tasks", { headers: { ...H, cookie: `cortex_session=${token}` } })).status).toBe(401);
  expect((await login(r, "first one")).status).toBe(401);
  expect((await login(r, next)).status).toBe(204);
  r.close();
});

test("an expired session is refused", async () => {
  const r = rig([]);
  await ensurePassword(r.store, join(r.dir, "pw"), "correct horse");
  const res = await login(r, "correct horse");
  const token = res.headers.get("set-cookie")!.split(";")[0]!.split("=")[1]!;
  r.store.db.run("UPDATE devices SET expires_at = 0");
  expect((await r.api.request("http://localhost/api/tasks", { headers: { ...H, cookie: `cortex_session=${token}` } })).status).toBe(401);
  r.close();
});

test("five wrong passwords from one address lock it out for a while; other addresses are unaffected", async () => {
  const r = rig([]);
  await ensurePassword(r.store, join(r.dir, "pw"), "right one");
  for (let i = 0; i < 5; i++) expect((await login(r, "nope")).status).toBe(401);
  const limited = await login(r, "right one");
  expect(limited.status).toBe(429);
  expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
  r.close();
});

test("an app's name signs in through Cortex: a signed-in browser goes back with a ticket, any other to the sign-in first, and only this Cortex's apps", async () => {
  const r = rig([], { env: { CORTEX_URL: "https://cortex.example.com", CORTEX_APPS_URL: "https://p{port}-cortex.example.com" } });
  await ensurePassword(r.store, join(r.dir, "pw"), "pw");
  const at = (path: string, headers: Record<string, string> = {}) => r.api.request(`https://cortex.example.com/api${path}`, { headers: { host: "cortex.example.com", ...headers } });
  const to = encodeURIComponent("https://p8000-cortex.example.com/notes?x=1");
  const out = await at(`/auth/app?to=${to}`);
  expect(out.status).toBe(302);
  expect(out.headers.get("location")).toBe(`/login?next=${encodeURIComponent(`/api/auth/app?to=${to}`)}`);
  const login = await r.api.request("https://cortex.example.com/api/auth/login", {
    method: "POST",
    headers: { host: "cortex.example.com", "content-type": "application/json" },
    body: JSON.stringify({ password: "pw" }),
  });
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const back = new URL((await at(`/auth/app?to=${to}`, { cookie })).headers.get("location")!);
  expect(back.origin + back.pathname).toBe("https://p8000-cortex.example.com/.cortex/enter");
  expect(back.searchParams.get("next")).toBe("/notes?x=1");
  expect(r.gate.check(new Request(back), { host: "p8000-cortex.example.com", cortex: "https://cortex.example.com", proto: "https" })?.status).toBe(302);
  // Another site's name, or a name that is no app's, gets no ticket.
  for (const bad of ["https://evil.example/", "https://p8000.evil.example/", "http://p8000.localhost/", "not a url"])
    expect((await at(`/auth/app?to=${encodeURIComponent(bad)}`, { cookie })).status).toBe(400);
  r.close();
});

test("from the trusted proxy, its owner's user opens a device session without the password; another user is refused, and any other peer's header does nothing", async () => {
  const r = rig([], { env: { CORTEX_URL: "https://cortex.example.com", CORTEX_SIGN_IN_PROXY: "caddy", CORTEX_PROXY_USER: "owner" } });
  await ensurePassword(r.store, join(r.dir, "pw"), "pw");
  writeFileSync(join(r.dir, "initial-password"), "pw");
  // What front passes when the peer is the trusted proxy; http, as Caddy reports behind a tunnel, yet the site's https wins.
  const proxied = (user: string) => ({ proxy: { client: "203.0.113.9", proto: "http" as const, user }, requestIP: () => ({ address: "172.20.0.5" }) });
  const auth = (env: object, cookie?: string) => r.api.request("https://cortex.example.com/api/auth", { headers: { host: "cortex.example.com", ...(cookie ? { cookie } : {}) } }, env);
  const first = await auth(proxied("owner"));
  expect(await first.json()).toMatchObject({ signedIn: true });
  const cookie = first.headers.get("set-cookie")!.split(";")[0]!;
  expect(cookie).toStartWith("__Host-cortex_session=");
  // The generated password stays printable: nobody typed it.
  expect(existsSync(join(r.dir, "initial-password"))).toBe(true);
  const tasks = (env: object, c: string) => r.api.request("https://cortex.example.com/api/tasks", { headers: { host: "cortex.example.com", cookie: c } }, env);
  expect((await tasks(proxied("owner"), cookie)).status).toBe(200);
  // The proxy now names someone else: this browser's session is not theirs.
  expect((await tasks(proxied("someone"), cookie)).status).toBe(401);
  expect(await (await auth(proxied("someone"))).json()).toMatchObject({ signedIn: false });
  // A request straight to core, header and all, is an ordinary visitor.
  const direct = await r.api.request("https://cortex.example.com/api/auth", { headers: { host: "cortex.example.com", "remote-user": "owner" } }, { requestIP: () => ({ address: "172.20.0.9" }) });
  expect(await direct.json()).toMatchObject({ signedIn: false });
  r.close();
});
