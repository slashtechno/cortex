import type { Context, Next } from "hono";
import { getCookie } from "hono/cookie";
import { getConnInfo } from "hono/bun";
import { verifyToken } from "./tokens.ts";

export const SESSION_COOKIE = "cortex_session";
export const TRUST_COOKIE = "cortex_trust";

// Only honor X-Forwarded-For if CORTEX_TRUST_PROXY=1 is set — trusting it unconditionally
// lets an attacker rotate the header per request and dodge the rate limiter entirely.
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
    // Plain HTTP on localhost by default — hardcoding Secure would break
    // login there. Set CORTEX_COOKIE_SECURE=1 once served over HTTPS.
    secure: process.env.CORTEX_COOKIE_SECURE === "1",
    maxAge: maxAgeSeconds,
  };
}
