// In-process HTTP server around the real app plus a logged-in session cookie.
import { websocket } from "hono/bun";

export async function startRouteServer(ip: string) {
  const { default: app } = await import("../../src/index.ts");
  const server = Bun.serve({ port: 0, fetch: app.fetch, websocket, idleTimeout: 0 });
  const base = `http://localhost:${server.port}`;
  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": ip },
    body: JSON.stringify({ password: "testpass123" }),
  });
  const cookie = login.headers.getSetCookie().find((c) => c.startsWith("cortex_session="))?.split(";")[0] ?? "";
  if (!cookie) throw new Error(`test login failed (${login.status})`);

  const api = (path: string, init: RequestInit = {}) =>
    fetch(`${base}/api${path}`, { ...init, headers: { Cookie: cookie, ...(init.headers as Record<string, string>) } });
  const json = (path: string, method: string, body: unknown) =>
    api(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  return { app, server, base, cookie, api, json, stop: () => server.stop(true) };
}
