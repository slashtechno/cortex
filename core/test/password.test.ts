// Changing the password: the current one is required, any length is accepted, and other devices are signed out.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { ensurePassword, verifyPassword } from "../src/auth/index.ts";
import { rig } from "./helpers.ts";

const H = { host: "localhost", "content-type": "application/json" };

test("a change needs the current password, takes one character, and keeps only this device signed in", async () => {
  const r = rig([]);
  await ensurePassword(r.store, join(r.dir, "pw"), "old password");
  const login = async () =>
    (await r.api.request("http://localhost/api/auth/login", { method: "POST", headers: H, body: JSON.stringify({ password: "old password" }) })).headers.get("set-cookie")!.split(";")[0]!;
  const mine = await login();
  const other = await login();
  const change = (body: object) => r.api.request("http://localhost/api/auth/password", { method: "POST", headers: { ...H, cookie: mine }, body: JSON.stringify(body) });
  const signedIn = async (cookie: string) => (await (await r.api.request("http://localhost/api/auth", { headers: { ...H, cookie } })).json()).signedIn;

  const wrong = await change({ current: "nope", password: "x" });
  expect(wrong.status).toBe(400);
  expect(await wrong.json()).toMatchObject({ field: "current" });
  expect((await change({ current: "old password", password: "" })).status).toBe(400);
  expect(await verifyPassword(r.store, "old password")).toBe(true);
  expect((await r.api.request("http://localhost/api/auth/password", { method: "POST", headers: H, body: JSON.stringify({ current: "old password", password: "x" }) })).status).toBe(401);

  expect((await change({ current: "old password", password: "x" })).status).toBe(204);
  expect(await verifyPassword(r.store, "x")).toBe(true);
  expect(await signedIn(mine)).toBe(true);
  expect(await signedIn(other)).toBe(false);
  r.close();
});
