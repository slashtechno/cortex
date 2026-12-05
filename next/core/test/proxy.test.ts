// Behind the gateway: only it may call the API, only its X-Forwarded-For counts, and a global cap limits rotating addresses.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { ensurePassword } from "../src/auth/index.ts";
import { createApi, proxyCheck } from "../src/http/index.ts";
import { rig } from "./helpers.ts";

const GATEWAY = "172.20.0.2";
const BOX = "172.21.0.3";
const from = (address: string) => ({ requestIP: () => ({ address }) });

function setup() {
  const r = rig([]);
  const api = createApi({ hosts: new Set(["localhost"]), store: r.store, tasks: r.tasks, runner: r.runner, model: r.model, box: r.box, deltas: new Map(), onDelta: new Set(), proxy: proxyCheck("gateway", async () => [GATEWAY]) });
  const login = (peer: string, password: string, xff?: string) =>
    api.request(
      "http://localhost/api/auth/login",
      { method: "POST", headers: { host: "localhost", "content-type": "application/json", ...(xff ? { "x-forwarded-for": xff } : {}) }, body: JSON.stringify({ password }) },
      from(peer),
    );
  return { r, api, login };
}

test("any peer other than the gateway or loopback is refused, whatever it claims", async () => {
  const { r, api } = setup();
  const get = (peer: string) => api.request("http://localhost/api/health/live", { headers: { host: "localhost", "x-forwarded-for": GATEWAY } }, from(peer));
  expect((await get(BOX)).status).toBe(403);
  expect((await get(`::ffff:${BOX}`)).status).toBe(403);
  expect((await get(GATEWAY)).status).toBe(200);
  expect((await get("127.0.0.1")).status).toBe(200);
  r.close();
});

test("X-Forwarded-For is ignored from a peer that is not the trusted proxy", async () => {
  const { r, login } = setup();
  await ensurePassword(r.store, join(r.dir, "pw"), "right");
  // Loopback is allowed to call, but its X-Forwarded-For is not believed: rotating it does not reset the limit.
  for (let i = 0; i < 5; i++) expect((await login("127.0.0.1", "wrong", `10.0.0.${i}`)).status).toBe(401);
  expect((await login("127.0.0.1", "right", "10.9.9.9")).status).toBe(429);
  // Through the gateway, the forwarded address is the client: a different client is not limited.
  expect((await login(GATEWAY, "right", "203.0.113.7")).status).toBe(204);
  r.close();
});

test("a global cap trips when failures come from many addresses", async () => {
  const { r, login } = setup();
  await ensurePassword(r.store, join(r.dir, "pw"), "right");
  for (let i = 0; i < 30; i++) expect((await login(GATEWAY, "wrong", `198.51.100.${i}`)).status).toBe(401);
  const res = await login(GATEWAY, "right", "203.0.113.99");
  expect(res.status).toBe(429);
  r.close();
});
