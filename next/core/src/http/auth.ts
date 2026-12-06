// Sign in, sign out, and the session check every other route sits behind.
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { rmSync } from "node:fs";
import { z } from "zod";
import type { AuthState } from "@cortex/shared";
import { createRateLimit, createSessions, setPassword, verifyPassword } from "../auth/index.ts";
import type { ApiDeps } from "./deps.ts";
import { clientIp } from "./peer.ts";

export const SESSION_COOKIE = "cortex_session";
/** Reachable without a session. */
export const PUBLIC_ROUTES = new Set(["/api/health", "/api/health/live", "/api/health/ready", "/api/auth", "/api/auth/login", "/api/auth/logout"]);

const Login = z.object({ password: z.string().min(1).max(1000) });
const Change = z.object({ current: z.string().max(1000), password: z.string().min(1, "Enter a new password.").max(1000) });

export function authRoutes(o: ApiDeps) {
  const sessions = createSessions(o.store);
  const { settings } = o;
  const limit = createRateLimit();
  const days = () => settings.get().sessionDays;
  const signedIn = (c: Context) => !!sessions.verify(getCookie(c, SESSION_COOKIE), days());

  const requireSession: MiddlewareHandler = async (c, next) => {
    if (PUBLIC_ROUTES.has(c.req.path) || signedIn(c)) return next();
    return c.json({ error: "Sign in to continue." }, 401);
  };

  const app = new Hono();
  app.get("/auth", (c) => c.json({ signedIn: signedIn(c), firstLogin: !o.store.home().firstLoginAt } satisfies AuthState));

  const verify = (p: string) => (o.verifyPassword ?? ((x: string) => verifyPassword(o.store, x)))(p);

  /** Checks a password through the login's limits: per-address backoff and one verification at a time. */
  async function limited(c: Context, password: string | null): Promise<Response | { succeeded: () => void }> {
    const ip = await clientIp(c, o.proxy);
    const wait = limit.retryAfter(ip);
    if (wait) return c.json({ error: `Too many attempts. Try again in ${Math.ceil(wait / 60)} min.` }, 429, { "retry-after": String(wait) });
    const busy = limit.queueFull();
    if (busy) return c.json({ error: `Too many sign-in attempts at once. Try again in ${busy} s.` }, 429, { "retry-after": String(busy) });
    const attempt = limit.attempt(ip);
    const ok = await limit.serial(o.sleep ?? Bun.sleep, async () => password !== null && (await verify(password)));
    return ok ? attempt : c.json({ error: "That password is not right." }, 401);
  }

  app.post("/auth/login", async (c) => {
    const body = Login.safeParse(await c.req.json().catch(() => null));
    const r = await limited(c, body.success ? body.data.password : null);
    if (r instanceof Response) return r;
    r.succeeded();
    const { token } = sessions.create(c.req.header("user-agent") ?? "", days());
    // The generated password has done its job once someone signs in with it.
    if (o.passwordFile) rmSync(o.passwordFile, { force: true });
    setCookie(c, SESSION_COOKIE, token, { httpOnly: true, sameSite: "Lax", path: "/", secure: !!o.secureCookies, maxAge: days() * 86_400 });
    return c.body(null, 204);
  });

  // Any length is accepted; every other device is signed out and this one stays.
  app.post("/auth/password", async (c) => {
    const body = Change.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: body.error.issues[0]?.message ?? "Invalid request." }, 400);
    const r = await limited(c, body.data.current);
    if (r instanceof Response) return r.status === 401 ? c.json({ error: "The current password is not right.", field: "current" }, 400) : r;
    r.succeeded();
    const device = sessions.verify(getCookie(c, SESSION_COOKIE), days());
    await setPassword(o.store, body.data.password, { ...(device ? { keep: device.id } : {}), ...(o.passwordFile ? { file: o.passwordFile } : {}) });
    return c.body(null, 204);
  });

  app.post("/auth/logout", (c) => {
    sessions.revoke(getCookie(c, SESSION_COOKIE));
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.body(null, 204);
  });

  /** The signed-in device of a request that passed the session check. */
  const device = (c: Context) => sessions.verify(getCookie(c, SESSION_COOKIE), days());

  return { app, requireSession, device };
}
