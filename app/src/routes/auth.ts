import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import {
  initAuth,
  verifyPassword,
  changePassword,
  clearGeneratedPasswordDisplay,
  pendingGeneratedPassword,
} from "../auth/password.ts";
import * as totp from "../auth/totp.ts";
import { clientIp, cookieOptions, requireAuth, SESSION_COOKIE, TRUST_COOKIE } from "../auth/middleware.ts";
import { clearFailedAttempts, rateLimited, recordFailedAttempt } from "../auth/rateLimit.ts";
import { createToken, revokeToken, sweepExpiredTokens, verifyToken } from "../auth/tokens.ts";

export const authRoutes = new Hono();

// Runs once at boot from index.ts, not per-request.
export async function bootstrapAuth() {
  const explicit = process.env.CORTEX_PASSWORD_OVERRIDE;
  const { password, wasGenerated } = await initAuth(explicit);
  if (wasGenerated) {
    console.log(`\nNo password set — generated one for first login:\n\n    ${password}\n`);
  }
  sweepExpiredTokens();
}

authRoutes.get("/auth/status", async (c) => {
  const totpEnabled = await totp.isEnabled();
  const generatedPassword = await pendingGeneratedPassword();
  return c.json({
    totpEnabled,
    generatedPassword: generatedPassword ?? null,
    // Surfaced so Settings can warn: a change made here gets silently
    // overwritten on the next boot if this env var is still set (see
    // password.ts's changePassword docstring) — not a secret itself, just
    // whether it's set.
    passwordOverrideActive: !!process.env.CORTEX_PASSWORD_OVERRIDE,
  });
});

authRoutes.post("/auth/password", requireAuth, async (c) => {
  const { currentPassword, newPassword } = await c.req.json<{ currentPassword?: string; newPassword?: string }>();
  if (!currentPassword || !newPassword) return c.json({ error: "currentPassword and newPassword are required" }, 400);
  try {
    await changePassword(currentPassword, newPassword);
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

authRoutes.post("/auth/login", async (c) => {
  const ip = clientIp(c);
  const retryAfter = rateLimited(ip);
  if (retryAfter > 0) {
    return c.json({ error: "too many attempts", retryAfterSeconds: retryAfter }, 429);
  }

  const body = await c.req.json<{ password?: string; code?: string; remember?: boolean }>();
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
        const trust = createToken("trust");
        setCookie(c, TRUST_COOKIE, trust.token, cookieOptions(30 * 24 * 60 * 60));
      }
    }
  }

  clearFailedAttempts(ip);
  await clearGeneratedPasswordDisplay();

  const session = createToken("session");
  setCookie(c, SESSION_COOKIE, session.token, cookieOptions(24 * 60 * 60));
  return c.json({ ok: true });
});

authRoutes.post("/auth/logout", requireAuth, async (c) => {
  revokeToken(getCookie(c, SESSION_COOKIE));
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return c.json({ ok: true });
});

authRoutes.get("/auth/session", requireAuth, (c) => c.json({ ok: true }));

authRoutes.get("/auth/totp/status", requireAuth, async (c) => c.json(await totp.status()));

// Re-verifies the password when TOTP is already enabled (a re-roll must
// prove the caller still knows the password, not just hold a live cookie).
authRoutes.post("/auth/totp/setup", requireAuth, async (c) => {
  const { password } = await c.req.json<{ password?: string }>();
  const alreadyEnabled = await totp.isEnabled();
  if (alreadyEnabled && !(password && (await verifyPassword(password)))) {
    return c.json({ error: "password required to re-roll TOTP" }, 401);
  }
  const secret = await totp.pendingSecret(alreadyEnabled);
  if (!secret) return c.json({ error: "could not start TOTP setup" }, 409);
  return c.json({ secret, uri: totp.provisioningUri(secret) });
});

authRoutes.post("/auth/totp/confirm", requireAuth, async (c) => {
  const { code } = await c.req.json<{ code?: string }>();
  const codes = code ? await totp.confirm(code) : undefined;
  if (!codes) return c.json({ error: "invalid code" }, 401);
  return c.json({ recoveryCodes: codes });
});

authRoutes.post("/auth/totp/disable", requireAuth, async (c) => {
  const { password } = await c.req.json<{ password?: string }>();
  if (!password || !(await verifyPassword(password))) {
    return c.json({ error: "invalid password" }, 401);
  }
  await totp.disable(true);
  return c.json({ ok: true });
});
