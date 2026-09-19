// Previously file-only knobs (TEMP_REFACTOR_DUMP.md section 6): session TTL, retention days,
// model timeout, and retry counts. This confirms PATCH /config actually writes and re-reads
// them, following admin-routes.test.ts's real-in-process-server pattern.
import { afterAll, beforeAll, expect, test } from "bun:test";

const { default: app } = await import("../src/index.ts");
const { deleteConfigOverrideKey } = await import("../src/config/load.ts");

const server = Bun.serve({ port: 0, fetch: app.fetch, idleTimeout: 0 });
const base = `http://localhost:${server.port}`;

function extractCookie(res: Response, name: string): string | undefined {
  const raw = res.headers.getSetCookie?.() ?? [res.headers.get("set-cookie") ?? ""];
  for (const c of raw) if (c.startsWith(`${name}=`)) return c.split(";")[0];
  return undefined;
}

let cookie: string;

beforeAll(async () => {
  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.3" },
    body: JSON.stringify({ password: "testpass123" }),
  });
  cookie = extractCookie(login, "cortex_session")!;
  expect(cookie).toBeTruthy();
});

afterAll(async () => {
  // These are scalar (not keyed-by-id) config sections shared by every other test file in the
  // same run — unlike providers/mcp_servers tests, which each use a uniquely-namespaced key and
  // so never need to clean up, a scalar override here would otherwise leak into whatever test
  // file happens to run after this one.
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
  server.stop(true);
});

function authedFetch(path: string, init: RequestInit = {}) {
  return fetch(`${base}${path}`, { ...init, headers: { ...init.headers, Cookie: cookie } });
}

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
