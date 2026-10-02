// TOTP second factor, required at login once enabled. Recovery codes are 8 single-use codes shown
// once at enable time and stored hashed.
import { randomBytes } from "node:crypto";
import * as OTPAuth from "otpauth";
import { loadAuth, saveAuth } from "./store.ts";

const ISSUER = "Cortex";
const RECOVERY_CODE_COUNT = 8;

export async function isEnabled(): Promise<boolean> {
  const auth = await loadAuth();
  return Boolean(auth.totp_secret) && Boolean(auth.totp_enabled);
}

// Re-rolling an already-enabled secret requires passwordReverified; otherwise returns undefined.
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

function codeMatches(secret: string, code: string): boolean {
  const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) });
  return totp.validate({ token: code.trim(), window: 1 }) !== null;
}

export function provisioningUri(secret: string): string {
  const totp = new OTPAuth.TOTP({
    issuer: ISSUER,
    label: "admin",
    secret: OTPAuth.Secret.fromBase32(secret),
  });
  return totp.toString();
}

// Verifies `code` against the pending secret, enables TOTP and returns fresh recovery codes
// (plaintext once; only hashes are stored).
export async function confirm(code: string): Promise<string[] | undefined> {
  const auth = await loadAuth();
  const secret = auth.totp_secret;
  if (!secret || !code) return undefined;
  if (!codeMatches(secret, code)) return undefined;

  auth.totp_enabled = true;
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => randomBytes(5).toString("hex"));
  auth.recovery_code_hashes = await Promise.all(codes.map((c) => Bun.password.hash(c)));
  await saveAuth(auth);
  return codes;
}

export async function verify(code: string): Promise<boolean> {
  const auth = await loadAuth();
  if (!auth.totp_enabled || !auth.totp_secret || !code) return false;
  return codeMatches(auth.totp_secret, code);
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

// The caller must already have re-verified the password.
export async function disable(passwordReverified: boolean): Promise<boolean> {
  if (!passwordReverified) return false;
  const auth = await loadAuth();
  delete auth.totp_secret;
  delete auth.totp_enabled;
  delete auth.recovery_code_hashes;
  await saveAuth(auth);
  return true;
}
