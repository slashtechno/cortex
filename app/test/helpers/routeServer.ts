// In-process HTTP server around the real app, plus a logged-in session cookie.
// Each server logs in from its own random X-Forwarded-For IP, so rate-limit buckets never overlap between files.
import { websocket } from "hono/bun";
import { installFakes } from "./fakeRuntime.ts";

const randomIp = () => {
  const [a, b, c] = crypto.getRandomValues(new Uint8Array(3));
  return `10.${a}.${b}.${c}`;
};

export function extractCookie(res: Response, name = "cortex_session"): string | undefined {
  return res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))?.split(";")[0];
}

export function postLogin(base: string, ip: string, body: Record<string, unknown> = { password: "testpass123" }) {
  return fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": ip },
    body: JSON.stringify(body),
  });
}

export async function loginAs(base: string, ip: string): Promise<string> {
  const res = await postLogin(base, ip);
  const cookie = extractCookie(res);
  if (!cookie) throw new Error(`test login failed (${res.status})`);
  return cookie;
}

export async function startAuthedServer(ip = randomIp()) {
  // The app boots against an in-memory runtime and box; the agent itself is tested in test/runtime.
  installFakes();
  const { default: app } = await import("../../src/index.ts");
  const server = Bun.serve({ port: 0, fetch: app.fetch, websocket, idleTimeout: 0 });
  const base = `http://localhost:${server.port}`;
  const cookie = await loginAs(base, ip);

  const withCookie = (init: RequestInit = {}): RequestInit => ({
    ...init,
    headers: { Cookie: cookie, ...(init.headers as Record<string, string>) },
  });
  // Takes a path starting with /api.
  const authedFetch = (path: string, init?: RequestInit) => fetch(`${base}${path}`, withCookie(init));
  // Takes a path relative to /api.
  const api = (path: string, init?: RequestInit) => authedFetch(`/api${path}`, init);
  const json = (path: string, method: string, body: unknown) =>
    api(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  return { app, server, base, ip, cookie, authedFetch, api, json, stop: () => server.stop(true) };
}
