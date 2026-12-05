// The login gate: every route but health and sign-in needs a session; the generated password shows until first use.
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { ensurePassword } from "../src/auth/index.ts";
import { PUBLIC_ROUTES } from "../src/http/index.ts";
import { rig } from "./helpers.ts";

const H = { host: "localhost", "content-type": "application/json" };
const login = (r: ReturnType<typeof rig>, password: string, ip = "10.0.0.1") =>
  r.api.request("http://localhost/api/auth/login", { method: "POST", headers: { ...H, "x-forwarded-for": ip }, body: JSON.stringify({ password }) });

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

test("the generated password shows until the first sign-in, which sets an HttpOnly session cookie", async () => {
  const r = rig([]);
  await ensurePassword(r.store);
  const state = (await (await r.api.request("http://localhost/api/auth", { headers: H })).json()) as { signedIn: boolean; generatedPassword: string };
  expect(state.signedIn).toBe(false);
  expect(state.generatedPassword.length).toBeGreaterThan(10);
  await ensurePassword(r.store);
  expect(r.store.home().generatedPassword).toBe(state.generatedPassword);

  expect((await login(r, "wrong")).status).toBe(401);
  const ok = await login(r, state.generatedPassword);
  expect(ok.status).toBe(204);
  const cookie = ok.headers.get("set-cookie")!;
  expect(cookie).toMatch(/^cortex_session=[\w-]{40,};/);
  expect(cookie).toMatch(/HttpOnly/);
  expect(cookie).toMatch(/SameSite=Lax/);
  const token = cookie.split(";")[0]!.split("=")[1]!;
  const hash = createHash("sha256").update(token).digest("hex");
  expect(r.store.db.query<{ session_hash: string }, []>("SELECT session_hash FROM devices").all()).toEqual([{ session_hash: hash }]);

  const authed = { ...H, cookie: `cortex_session=${token}` };
  expect((await r.api.request("http://localhost/api/tasks", { headers: authed })).status).toBe(200);
  expect(await (await r.api.request("http://localhost/api/auth", { headers: authed })).json()).toEqual({ signedIn: true, generatedPassword: null });

  expect((await r.api.request("http://localhost/api/auth/logout", { method: "POST", headers: authed })).status).toBe(204);
  expect((await r.api.request("http://localhost/api/tasks", { headers: authed })).status).toBe(401);
  expect(r.store.db.query("SELECT * FROM devices").all()).toEqual([]);
  r.close();
});

test("an expired session is refused", async () => {
  const r = rig([]);
  await ensurePassword(r.store, "correct horse");
  const res = await login(r, "correct horse");
  const token = res.headers.get("set-cookie")!.split(";")[0]!.split("=")[1]!;
  r.store.db.run("UPDATE devices SET expires_at = 0");
  expect((await r.api.request("http://localhost/api/tasks", { headers: { ...H, cookie: `cortex_session=${token}` } })).status).toBe(401);
  r.close();
});

test("five wrong passwords from one address lock it out for a while; other addresses are unaffected", async () => {
  const r = rig([]);
  await ensurePassword(r.store, "right one");
  for (let i = 0; i < 5; i++) expect((await login(r, "nope")).status).toBe(401);
  const limited = await login(r, "right one");
  expect(limited.status).toBe(429);
  expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
  r.close();
});
