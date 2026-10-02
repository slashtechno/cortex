// PATCH /config writes and re-reads the session TTL, retention, model timeout, retry and identity settings.
import { afterAll, expect, test } from "bun:test";
import { startAuthedServer } from "../helpers/routeServer.ts";

const { deleteConfigOverrideKey } = await import("../../src/config/load.ts");

const ctx = await startAuthedServer();
const { authedFetch } = ctx;

afterAll(async () => {
  // Scalar overrides would otherwise leak into every later file.
  await Promise.all([
    deleteConfigOverrideKey("auth", "session_ttl_minutes"),
    deleteConfigOverrideKey("sessions", "retention_days"),
    deleteConfigOverrideKey("model", "timeout_s"),
    deleteConfigOverrideKey("agent", "max_tool_retries"),
    deleteConfigOverrideKey("agent", "max_model_retries"),
    deleteConfigOverrideKey("agent", "loop_interval_seconds"),
    deleteConfigOverrideKey("identity", "name"),
    deleteConfigOverrideKey("identity", "timezone"),
  ]);
  ctx.stop();
});

test("PATCH /config writes and reads back auth, sessions, model, and agent retry settings", async () => {
  const patched = await (
    await authedFetch("/api/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        auth: { session_ttl_minutes: 43200 },
        sessions: { retention_days: 45 },
        model: { timeout_s: 90 },
        agent: { max_tool_retries: 5, max_model_retries: 4, loop_interval_seconds: 10 },
      }),
    })
  ).json();

  expect(patched.auth.session_ttl_minutes).toBe(43200);
  expect(patched.sessions.retention_days).toBe(45);
  expect(patched.model.timeout_s).toBe(90);
  expect(patched.agent.max_tool_retries).toBe(5);
  expect(patched.agent.max_model_retries).toBe(4);
  // No scheduler/heartbeat was started in this test process, so the restart calls this triggers
  // (settings.ts's PATCH /config) must no-op rather than throw — this asserts the request itself
  // still succeeds, i.e. the write path tolerates that no-op.
  expect(patched.agent.loop_interval_seconds).toBe(10);

  const refetched = await (await authedFetch("/api/config")).json();
  expect(refetched.auth.session_ttl_minutes).toBe(43200);
  expect(refetched.sessions.retention_days).toBe(45);
});

test("PATCH /config writes and reads back identity", async () => {
  const patched = await (
    await authedFetch("/api/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identity: { name: "Alex", timezone: "America/Los_Angeles" } }),
    })
  ).json();
  expect(patched.identity.name).toBe("Alex");
  expect(patched.identity.timezone).toBe("America/Los_Angeles");

  const refetched = await (await authedFetch("/api/config")).json();
  expect(refetched.identity.name).toBe("Alex");
  expect(refetched.identity.timezone).toBe("America/Los_Angeles");
});

test("PATCH /config rejects an empty body", async () => {
  const res = await authedFetch("/api/config", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  expect(res.status).toBe(400);
});
