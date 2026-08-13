import type { Context, Next } from "hono";
import { getCookie } from "hono/cookie";
import { getConnInfo } from "hono/bun";
import { verifyToken } from "./tokens.ts";

export const SESSION_COOKIE = "cortex_session";
export const TRUST_COOKIE = "cortex_trust";

// The real TCP peer address, from Bun's own connection info — not a header,
// which any client can set to whatever it wants. Only honor X-Forwarded-For
// (the actual client IP, when Caddy is in front) if CORTEX_TRUST_PROXY=1 is
// explicitly set — trusting it unconditionally would let an attacker rotate
// the header per request and dodge the rate limiter entirely, and NOT
// trusting it when there really is a reverse proxy would bucket every
// request to the proxy's one IP, locking the real caller out with everyone
// else's failed attempts.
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
