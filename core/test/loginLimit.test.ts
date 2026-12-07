// Sign-in limits: failures from many addresses add delay without locking the owner out, attempts are verified one at a time, and the box's addresses resolve again on a miss.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { ensurePassword } from "../src/auth/index.ts";
import { createApi, proxyCheck } from "../src/http/index.ts";
import { rig } from "./helpers.ts";

const from = (address: string) => ({ requestIP: () => ({ address }) });

function setup(sleep: (ms: number) => Promise<void> = async () => {}, verifyPassword?: (p: string) => Promise<boolean>) {
  const r = rig([]);
  const api = createApi({
    ...r,
    hosts: new Set(["localhost"]),
    deltas: new Map(),
    onDelta: new Set(),
    sleep,
    ...(verifyPassword ? { verifyPassword } : {}),
  });
  const login = (peer: string, password: string) =>
    api.request("http://localhost/api/auth/login", { method: "POST", headers: { host: "localhost", "content-type": "application/json" }, body: JSON.stringify({ password }) }, from(peer));
  return { r, api, login };
}

test("an address check takes several names or addresses, and a name that does not resolve matches nothing", async () => {
  const resolve = async (n: string) => {
    if (n === "box") return ["172.20.0.2"];
    if (n === "203.0.113.9") return [n];
    throw new Error("ENOTFOUND");
  };
  const check = proxyCheck("box, 203.0.113.9", resolve);
  expect(await check.isProxy("172.20.0.2")).toBe(true);
  expect(await check.isProxy("203.0.113.9")).toBe(true);
  expect(await check.isProxy("172.21.0.3")).toBe(false);
  expect(await proxyCheck("missing", resolve).isProxy("172.21.0.3")).toBe(false);
});

test("X-Forwarded-For is never believed: rotating it does not reset an address's limit", async () => {
  const { r, api } = setup();
  await ensurePassword(r.store, join(r.dir, "pw"), "right");
  const login = (password: string, xff: string) =>
    api.request(
      "http://localhost/api/auth/login",
      { method: "POST", headers: { host: "localhost", "content-type": "application/json", "x-forwarded-for": xff }, body: JSON.stringify({ password }) },
      from("172.20.0.2"),
    );
  for (let i = 0; i < 5; i++) expect((await login("wrong", `10.0.0.${i}`)).status).toBe(401);
  expect((await login("right", "10.9.9.9")).status).toBe(429);
  r.close();
});

test("failures from many addresses slow every attempt, capped near 5 s, and never lock the owner out", async () => {
  const waits: number[] = [];
  const { r, login } = setup((ms) => (waits.push(ms), Promise.resolve()));
  await ensurePassword(r.store, join(r.dir, "pw"), "right");
  for (let i = 0; i < 40; i++) expect((await login(`198.51.100.${i}`, "wrong")).status).toBe(401);
  expect(waits.slice(0, 3)).toEqual([250, 500, 750]);
  expect(Math.max(...waits)).toBe(5000);
  const res = await login("203.0.113.99", "right");
  expect(res.status).toBe(204);
  expect(waits.at(-1)).toBe(5000);
  r.close();
  // 41 real password hashes take about 3 s alone, past bun's 5 s default under the full suite's load.
}, 20_000);

test("concurrent attempts are verified one at a time after the growing delay, or refused while too many wait", async () => {
  const waits: number[] = [];
  let active = 0;
  let overlaps = 0;
  const verify = async (p: string) => {
    if (++active > 1) overlaps++;
    await Bun.sleep(2);
    active--;
    return p === "right";
  };
  const { r, login } = setup((ms) => (waits.push(ms), Bun.sleep(1)), verify);
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => login(`198.51.100.${i}`, "wrong")));
  const statuses = results.map((x) => x.status);
  expect(statuses.filter((s) => s !== 401 && s !== 429)).toEqual([]);
  expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
  expect(results.find((x) => x.status === 429)!.headers.get("retry-after")).toBe("5");
  const verified = statuses.filter((s) => s === 401).length;
  // Every verified attempt waited for the other recorded attempts, so together they took at least the cumulative delay.
  expect(waits).toHaveLength(verified);
  expect(waits.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(Array.from({ length: verified }, (_, i) => i * 250).reduce((a, b) => a + b, 0));
  expect(overlaps).toBe(0);
  expect((await login("203.0.113.50", "right")).status).toBe(204);
  expect(overlaps).toBe(0);
  r.close();
});
