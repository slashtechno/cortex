// Behind a proxy: only a trusted proxy's X-Forwarded-For counts, and failures from many addresses add delay.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { ensurePassword } from "../src/auth/index.ts";
import { createApi, localPeers, proxyCheck } from "../src/http/index.ts";
import { rig } from "./helpers.ts";

const PROXY = "172.20.0.2";
const OTHER = "172.21.0.3";
const from = (address: string) => ({ requestIP: () => ({ address }) });

function setup(sleep: (ms: number) => Promise<void> = async () => {}, verifyPassword?: (p: string) => Promise<boolean>) {
  const r = rig([]);
  const api = createApi({
    ...r,
    hosts: new Set(["localhost"]),
    deltas: new Map(),
    onDelta: new Set(),
    proxy: proxyCheck("caddy", async () => [PROXY]),
    sleep,
    ...(verifyPassword ? { verifyPassword } : {}),
  });
  const login = (peer: string, password: string, xff?: string) =>
    api.request(
      "http://localhost/api/auth/login",
      { method: "POST", headers: { host: "localhost", "content-type": "application/json", ...(xff ? { "x-forwarded-for": xff } : {}) }, body: JSON.stringify({ password }) },
      from(peer),
    );
  return { r, api, login };
}

test("the trusted proxy list takes several names or addresses, and a name that does not resolve trusts nothing", async () => {
  const resolve = async (n: string) => {
    if (n === "caddy") return [PROXY];
    if (n === "203.0.113.9") return [n];
    throw new Error("ENOTFOUND");
  };
  const check = proxyCheck("caddy, tailscale 203.0.113.9", resolve);
  expect(await check.isProxy(PROXY)).toBe(true);
  expect(await check.isProxy("203.0.113.9")).toBe(true);
  expect(await check.isProxy(OTHER)).toBe(false);
  expect(await proxyCheck("missing", resolve).isProxy(OTHER)).toBe(false);
});

test("local peers are loopback and this machine's own interface addresses, in any form", async () => {
  const local = localPeers(() => ["172.17.0.5", "fe80::1"]);
  for (const ip of ["127.0.0.1", "127.8.9.1", "::1", "172.17.0.5", "fe80::1"]) expect(await local.isProxy(ip)).toBe(true);
  expect(await local.isProxy(OTHER)).toBe(false);
});

test("X-Forwarded-For is ignored from a peer that is not the trusted proxy", async () => {
  const { r, login } = setup();
  await ensurePassword(r.store, join(r.dir, "pw"), "right");
  // Loopback is allowed to call, but its X-Forwarded-For is not believed: rotating it does not reset the limit.
  for (let i = 0; i < 5; i++) expect((await login("127.0.0.1", "wrong", `10.0.0.${i}`)).status).toBe(401);
  expect((await login("127.0.0.1", "right", "10.9.9.9")).status).toBe(429);
  // Through the proxy, the forwarded address is the client: a different client is not limited.
  expect((await login(PROXY, "right", "203.0.113.7")).status).toBe(204);
  r.close();
});

test("failures from many addresses slow every attempt, capped near 5 s, and never lock the owner out", async () => {
  const waits: number[] = [];
  const { r, login } = setup((ms) => (waits.push(ms), Promise.resolve()));
  await ensurePassword(r.store, join(r.dir, "pw"), "right");
  for (let i = 0; i < 40; i++) expect((await login(PROXY, "wrong", `198.51.100.${i}`)).status).toBe(401);
  expect(waits.slice(0, 3)).toEqual([250, 500, 750]);
  expect(Math.max(...waits)).toBe(5000);
  const res = await login(PROXY, "right", "203.0.113.99");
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
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => login(PROXY, "wrong", `198.51.100.${i}`)));
  const statuses = results.map((x) => x.status);
  expect(statuses.filter((s) => s !== 401 && s !== 429)).toEqual([]);
  expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
  expect(results.find((x) => x.status === 429)!.headers.get("retry-after")).toBe("5");
  const verified = statuses.filter((s) => s === 401).length;
  // Every verified attempt waited for the other recorded attempts, so together they took at least the cumulative delay.
  expect(waits).toHaveLength(verified);
  expect(waits.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(Array.from({ length: verified }, (_, i) => i * 250).reduce((a, b) => a + b, 0));
  expect(overlaps).toBe(0);
  expect((await login(PROXY, "right", "203.0.113.50")).status).toBe(204);
  expect(overlaps).toBe(0);
  r.close();
});
