import type { Context, Next } from "hono";
import { getCookie } from "hono/cookie";
import { getConnInfo } from "hono/bun";
import { verifyToken } from "./tokens.ts";

export const SESSION_COOKIE = "cortex_session";
export const TRUST_COOKIE = "cortex_trust";

// X-Forwarded-For is honored only with CORTEX_TRUST_PROXY=1; otherwise an attacker could rotate it to dodge the rate limiter.
export function clientIp(c: Context): string {
  if (process.env.CORTEX_TRUST_PROXY === "1") {
    const forwarded = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
    if (forwarded) return forwarded;
  }
  try {
    return getConnInfo(c).remote.address ?? "unknown";
  } catch {
    return "unknown";
  }
}

export async function requireAuth(c: Context, next: Next) {
  const token = getCookie(c, SESSION_COOKIE);
  if (!verifyToken(token, "session")) {
    return c.json({ error: "unauthorized" }, 401);
  }
  await next();
}

export function cookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    sameSite: "Lax" as const,
    path: "/",
    // Secure would break login over plain HTTP on localhost; set CORTEX_COOKIE_SECURE=1 behind HTTPS.
    secure: process.env.CORTEX_COOKIE_SECURE === "1",
    maxAge: maxAgeSeconds,
  };
}
