// Sign in, sign out, and the session check every other route sits behind.
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { rmSync } from "node:fs";
import { z } from "zod";
import type { AuthState } from "@cortex/shared";
import { createRateLimit, createSessions, verifyPassword } from "../auth/index.ts";
import type { ApiDeps } from "./deps.ts";
import { clientIp } from "./peer.ts";

export const SESSION_COOKIE = "cortex_session";
/** Reachable without a session. */
export const PUBLIC_ROUTES = new Set(["/api/health", "/api/health/live", "/api/health/ready", "/api/auth", "/api/auth/login", "/api/auth/logout"]);

const Login = z.object({ password: z.string().min(1).max(1000) });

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

  app.post("/auth/login", async (c) => {
    const ip = await clientIp(c, o.proxy);
    const wait = limit.retryAfter(ip);
    if (wait) return c.json({ error: `Too many attempts. Try again in ${Math.ceil(wait / 60)} min.` }, 429, { "retry-after": String(wait) });
    const delay = limit.delay();
    if (delay) await (o.sleep ?? Bun.sleep)(delay);
    const body = Login.safeParse(await c.req.json().catch(() => null));
    if (!body.success || !(await verifyPassword(o.store, body.data.password))) {
      limit.fail(ip);
      return c.json({ error: "That password is not right." }, 401);
    }
    limit.clear(ip);
    const { token } = sessions.create(c.req.header("user-agent") ?? "", days());
    // The generated password has done its job once someone signs in with it.
    if (o.passwordFile) rmSync(o.passwordFile, { force: true });
    setCookie(c, SESSION_COOKIE, token, { httpOnly: true, sameSite: "Lax", path: "/", secure: !!o.secureCookies, maxAge: days() * 86_400 });
    return c.body(null, 204);
  });

  app.post("/auth/logout", (c) => {
    sessions.revoke(getCookie(c, SESSION_COOKIE));
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.body(null, 204);
  });

  return { app, requireSession };
}
