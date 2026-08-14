// Password hashing via Bun's native Bun.password — defaults to argon2id
// (stronger than the old Python system's bcrypt), no separate dependency.
import { randomBytes } from "node:crypto";
import { loadAuth, saveAuth } from "./store.ts";

function generatePassword(): string {
  // Equivalent to Python's secrets.token_urlsafe(16): 16 random bytes,
  // base64url, no padding.
  return randomBytes(16).toString("base64url");
}

export interface InitResult {
  password: string;
  wasGenerated: boolean;
}

// Idempotent: safe to call on every boot. Mints a random password the first
// time only, and reuses it on every later call so restarts don't churn it.
export async function initAuth(explicitPassword?: string): Promise<InitResult> {
  const auth = await loadAuth();
  let wasGenerated = false;
  let password = explicitPassword;

  // One-time manual override: a plaintext "password" key gets hashed in and
  // deleted, unlike an env override it won't keep re-applying.
  const manual = auth.password;
  delete auth.password;
  if (manual && !password) password = manual;

  if (password) {
    auth.password_hash = await Bun.password.hash(password);
    auth.initialized = true;
    delete auth._generated_password;
  } else if (!auth.password_hash) {
    password = generatePassword();
    auth.password_hash = await Bun.password.hash(password);
    auth.initialized = true;
    auth._generated_password = password;
    wasGenerated = true;
  } else if (auth._generated_password) {
    password = auth._generated_password;
  } else {
    password = "(set via Settings -> Password)";
  }

  await saveAuth(auth);
  return { password, wasGenerated };
}

// Stops the login page from displaying the auto-generated password, once
// the human has proven they saw it by logging in with it. Only clears the
// plaintext display copy — password_hash (what actually verifies logins)
// is untouched.
export async function clearGeneratedPasswordDisplay(): Promise<void> {
  const auth = await loadAuth();
  if (auth._generated_password) {
    delete auth._generated_password;
    await saveAuth(auth);
  }
}

export async function verifyPassword(password: string): Promise<boolean> {
  const auth = await loadAuth();
  if (!auth.password_hash) return false;
  return Bun.password.verify(password, auth.password_hash);
}

// The README-promised "changeable later from Settings" path — never existed
// as a route before this. Writes password_hash directly (not through
// initAuth's `explicitPassword` param) since that param is meant for the
// CORTEX_PASSWORD_OVERRIDE env var, which re-applies on every boot; routing
// a Settings change through it would just get silently overwritten on the
// next restart if that env var is still set. See routes/auth.ts's
// /auth/password for the override-still-set warning surfaced to the UI.
export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  if (!(await verifyPassword(currentPassword))) throw new Error("current password is incorrect");
  if (newPassword.length < 8) throw new Error("new password must be at least 8 characters");

  const auth = await loadAuth();
  auth.password_hash = await Bun.password.hash(newPassword);
  delete auth._generated_password;
  await saveAuth(auth);
}

// Exposed so the login page can show the freshly-generated password without
// a second auth.json read racing initAuth()'s write.
export async function pendingGeneratedPassword(): Promise<string | undefined> {
  const auth = await loadAuth();
  return auth._generated_password;
}
