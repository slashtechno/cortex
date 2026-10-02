import { Hono } from "hono";
import { z } from "zod";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import {
  initAuth,
  verifyPassword,
  changePassword,
  clearGeneratedPasswordDisplay,
  pendingGeneratedPassword,
} from "../auth/password.ts";
import * as totp from "../auth/totp.ts";
import { clientIp, cookieOptions, SESSION_COOKIE, TRUST_COOKIE } from "../auth/middleware.ts";
import { clearFailedAttempts, rateLimited, recordFailedAttempt } from "../auth/rateLimit.ts";
import { createToken, revokeToken, sweepExpiredTokens, verifyToken } from "../auth/tokens.ts";
import { jsonBody, badRequest } from "./validate.ts";

const changePasswordSchema = z.object({ currentPassword: z.string().optional(), newPassword: z.string().optional() });
const loginSchema = z.object({ password: z.string().optional(), code: z.string().optional(), remember: z.boolean().optional() });
const totpPasswordSchema = z.object({ password: z.string().optional() });
const totpCodeSchema = z.object({ code: z.string().optional() });

export async function bootstrapAuth() {
  const explicit = process.env.CORTEX_PASSWORD_OVERRIDE;
  const { password, wasGenerated } = await initAuth(explicit);
  if (wasGenerated) {
    console.log(`\nNo password set — generated one for first login:\n\n    ${password}\n`);
  }
  sweepExpiredTokens();
}

// Cookie lifetime follows the token's own expiry so the two cannot drift apart.
function cookieFor(token: { expiresAt: string }) {
  return cookieOptions(Math.max(0, Math.floor((new Date(token.expiresAt).getTime() - Date.now()) / 1000)));
}

// Reachable without a session cookie; index.ts mounts this before the auth middleware.
export const publicAuthRoutes = new Hono()
  .get("/auth/status", async (c) => {
    const totpEnabled = await totp.isEnabled();
    const generatedPassword = await pendingGeneratedPassword();
    return c.json({
      totpEnabled,
      generatedPassword: generatedPassword ?? null,
      // Settings warns on this: the env var overwrites a changed password on the next boot.
      passwordOverrideActive: !!process.env.CORTEX_PASSWORD_OVERRIDE,
    });
  })
  .post("/auth/login", jsonBody(loginSchema), async (c) => {
    const ip = clientIp(c);
    const retryAfter = rateLimited(ip);
    if (retryAfter > 0) {
      return c.json({ error: "too many attempts", retryAfterSeconds: retryAfter }, 429);
    }

    const body = c.req.valid("json");
    const password = body.password ?? "";

    if (!password || !(await verifyPassword(password))) {
      recordFailedAttempt(ip);
      return c.json({ error: "invalid credentials" }, 401);
    }

    const totpEnabled = await totp.isEnabled();
    if (totpEnabled) {
      const trusted = verifyToken(getCookie(c, TRUST_COOKIE), "trust");
      if (!trusted) {
        const code = (body.code ?? "").trim();
        const ok = code.length === 10 ? await totp.verifyRecoveryCode(code) : await totp.verify(code);
        if (!ok) {
          recordFailedAttempt(ip);
          return c.json({ error: "invalid or missing TOTP code" }, 401);
        }
        if (body.remember) {
          const trust = await createToken("trust");
          setCookie(c, TRUST_COOKIE, trust.token, cookieFor(trust));
        }
      }
    }

    clearFailedAttempts(ip);
    await clearGeneratedPasswordDisplay();

    const session = await createToken("session");
    setCookie(c, SESSION_COOKIE, session.token, cookieFor(session));
    return c.json({ ok: true });
  });

// Everything here sits behind the auth middleware that index.ts mounts ahead of it.
export const authedAuthRoutes = new Hono()
  .post("/auth/password", jsonBody(changePasswordSchema), async (c) => {
    const { currentPassword, newPassword } = c.req.valid("json");
    if (!currentPassword || !newPassword) return c.json({ error: "currentPassword and newPassword are required" }, 400);
    try {
      await changePassword(currentPassword, newPassword);
      return c.json({ ok: true });
    } catch (err) {
      return badRequest(c, err);
    }
  })
  .post("/auth/logout", async (c) => {
    revokeToken(getCookie(c, SESSION_COOKIE));
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.json({ ok: true });
  })
  .get("/auth/session", (c) => c.json({ ok: true }))
  .get("/auth/totp/status", async (c) => c.json(await totp.status()))
  // Re-rolling an enabled TOTP re-verifies the password, not just the cookie.
  .post("/auth/totp/setup", jsonBody(totpPasswordSchema), async (c) => {
    const { password } = c.req.valid("json");
    const alreadyEnabled = await totp.isEnabled();
    if (alreadyEnabled && !(password && (await verifyPassword(password)))) {
      return c.json({ error: "password required to re-roll TOTP" }, 401);
    }
    const secret = await totp.pendingSecret(alreadyEnabled);
    if (!secret) return c.json({ error: "could not start TOTP setup" }, 409);
    return c.json({ secret, uri: totp.provisioningUri(secret) });
  })
  .post("/auth/totp/confirm", jsonBody(totpCodeSchema), async (c) => {
    const { code } = c.req.valid("json");
    const codes = code ? await totp.confirm(code) : undefined;
    if (!codes) return c.json({ error: "invalid code" }, 401);
    return c.json({ recoveryCodes: codes });
  })
  .post("/auth/totp/disable", jsonBody(totpPasswordSchema), async (c) => {
    const { password } = c.req.valid("json");
    if (!password || !(await verifyPassword(password))) {
      return c.json({ error: "invalid password" }, 401);
    }
    await totp.disable(true);
    return c.json({ ok: true });
  });
