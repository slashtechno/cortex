import { afterAll, expect, test } from "bun:test";

const { default: app } = await import("../../src/index.ts");
const { startRouteServer } = await import("../helpers/routeServer.ts");
const { loadConfig } = await import("../../src/config/load.ts");

const ctx = await startRouteServer("10.7.0.1");
afterAll(() => ctx.stop());

const PUBLIC = new Set(["GET /api/auth/status", "POST /api/auth/login"]);

test("every route except the public ones answers 401 without a session cookie", async () => {
  const seen = new Set<string>();
  for (const r of app.routes) {
    if (r.method === "ALL") continue;
    const key = `${r.method} ${r.path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (PUBLIC.has(key)) continue;
    const path = r.path.replace(/:(\w+)(\{[^}]*\})?/g, "x");
    const res = await fetch(`${ctx.base}${path}`, {
      method: r.method,
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.7.0.2" },
      body: r.method === "GET" || r.method === "DELETE" ? undefined : "{}",
    });
    expect({ key, status: res.status }).toEqual({ key, status: 401 });
  }
  expect(seen.has("GET /api/browser/ws")).toBe(true);
  expect(seen.has("GET /api/sessions/:id/terminal/ws")).toBe(true);
  expect(seen.size).toBeGreaterThan(40);
});

test("the public routes are reachable without a cookie", async () => {
  const res = await fetch(`${ctx.base}/api/auth/status`);
  expect(res.status).toBe(200);
});

test("login cookie lifetime follows the configured session TTL", async () => {
  const res = await fetch(`${ctx.base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.7.0.3" },
    body: JSON.stringify({ password: "testpass123" }),
  });
  const setCookie = res.headers.getSetCookie().find((c) => c.startsWith("cortex_session="))!;
  const maxAge = Number(/Max-Age=(\d+)/i.exec(setCookie)![1]);
  const ttl = (await loadConfig()).auth!.session_ttl_minutes! * 60;
  expect(Math.abs(maxAge - ttl)).toBeLessThan(10);
});
