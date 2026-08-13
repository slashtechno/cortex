// TOTP second factor, always required at login once enabled. Recovery codes
// are the bypass for a lost authenticator: 8 single-use codes shown once at
// enable time, stored as password hashes (never plaintext) so a leaked
// auth.json doesn't hand out working codes directly.
import { randomBytes } from "node:crypto";
import * as OTPAuth from "otpauth";
import { loadAuth, saveAuth } from "./store.ts";

const ISSUER = "Cortex";
const RECOVERY_CODE_COUNT = 8;

export async function isEnabled(): Promise<boolean> {
  const auth = await loadAuth();
  return Boolean(auth.totp_secret) && Boolean(auth.totp_enabled);
}

// Returns the not-yet-confirmed secret, generating a fresh one if none is
// pending. If TOTP is already enabled, re-rolling requires
// `passwordReverified=true` (caller must have already re-verified the
// current password) — without that, returns undefined rather than silently
// handing a fresh secret to anyone merely holding a session cookie.
export async function pendingSecret(passwordReverified = false): Promise<string | undefined> {
  const auth = await loadAuth();
  if (auth.totp_secret && !auth.totp_enabled) return auth.totp_secret;
  if (auth.totp_enabled && !passwordReverified) return undefined;

  const secret = new OTPAuth.Secret({ size: 20 }).base32;
  auth.totp_secret = secret;
  auth.totp_enabled = false;
  await saveAuth(auth);
  return secret;
}

export function provisioningUri(secret: string): string {
  const totp = new OTPAuth.TOTP({
    issuer: ISSUER,
    label: "admin",
    secret: OTPAuth.Secret.fromBase32(secret),
  });
  return totp.toString();
}

// Verifies `code` against the pending secret; if valid, enables TOTP and
// mints a fresh set of recovery codes (returned once, in plaintext — only
// their hashes are persisted).
export async function confirm(code: string): Promise<string[] | undefined> {
  const auth = await loadAuth();
  const secret = auth.totp_secret;
  if (!secret || !code) return undefined;
  const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) });
  if (totp.validate({ token: code.trim(), window: 1 }) === null) return undefined;

  auth.totp_enabled = true;
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => randomBytes(5).toString("hex"));
  auth.recovery_code_hashes = await Promise.all(codes.map((c) => Bun.password.hash(c)));
  await saveAuth(auth);
  return codes;
}

// Verifies a live TOTP code (not a recovery code — see verifyRecoveryCode).
export async function verify(code: string): Promise<boolean> {
  const auth = await loadAuth();
  if (!auth.totp_enabled || !auth.totp_secret || !code) return false;
  const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(auth.totp_secret) });
  return totp.validate({ token: code.trim(), window: 1 }) !== null;
}

// Single-use: removed on successful match.
export async function verifyRecoveryCode(code: string): Promise<boolean> {
  const auth = await loadAuth();
  if (!auth.totp_enabled || !code) return false;
  const hashes = auth.recovery_code_hashes ?? [];
  for (let i = 0; i < hashes.length; i++) {
    if (await Bun.password.verify(code.trim(), hashes[i]!)) {
      hashes.splice(i, 1);
      auth.recovery_code_hashes = hashes;
      await saveAuth(auth);
      return true;
    }
  }
  return false;
}

export async function status(): Promise<{ enabled: boolean; remainingRecoveryCodes: number }> {
  const auth = await loadAuth();
  return {
    enabled: Boolean(auth.totp_secret) && Boolean(auth.totp_enabled),
    remainingRecoveryCodes: (auth.recovery_code_hashes ?? []).length,
  };
}

// Caller must have already re-verified the password before calling this —
// that check belongs at the route layer, alongside the rest of the
// request's auth context.
export async function disable(passwordReverified: boolean): Promise<boolean> {
  if (!passwordReverified) return false;
  const auth = await loadAuth();
  delete auth.totp_secret;
  delete auth.totp_enabled;
  delete auth.recovery_code_hashes;
  await saveAuth(auth);
  return true;
}
