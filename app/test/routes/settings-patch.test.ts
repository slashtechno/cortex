import { afterAll, expect, test } from "bun:test";

const { startRouteServer } = await import("../helpers/routeServer.ts");

const { deleteConfigOverrideKey } = await import("../../src/config/load.ts");

const ctx = await startRouteServer("10.7.3.1");
afterAll(async () => {
  ctx.stop();
  await deleteConfigOverrideKey("model", "reasoning_effort");
  await deleteConfigOverrideKey("classifier", "timeout_s");
});

test("PATCH /config rejects an empty patch", async () => {
  expect((await ctx.json("/config", "PATCH", {})).status).toBe(400);
});

test("PATCH /config rejects a non-positive classifier timeout", async () => {
  expect((await ctx.json("/config", "PATCH", { classifier: { timeout_s: 0 } })).status).toBe(400);
});

test("PATCH /config with null reasoning_effort stores the cleared sentinel", async () => {
  const res = await ctx.json("/config", "PATCH", { model: { reasoning_effort: null } });
  expect(res.status).toBe(200);
  expect(((await res.json()) as { model: { reasoning_effort: string } }).model.reasoning_effort).toBe("");
});
