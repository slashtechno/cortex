// Password hashing via Bun's native Bun.password — defaults to argon2id
// (stronger than the old Python system's bcrypt), no separate dependency.
import { randomBytes } from "node:crypto";
import { loadAuth, saveAuth } from "./store.ts";

// Exported so config/secrets.ts's CORTEX_VAULT_PASSWORD/EXEC_TOKEN auto-generation reuses the same
// primitive instead of a second random-string generator — byteLength is caller-tunable since a
// login password and a bearer token don't need the same entropy budget.
export function generateSecret(byteLength = 16): string {
  return randomBytes(byteLength).toString("base64url");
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

  // One-time manual override: hashed in and deleted, unlike an env override it won't re-apply.
  const manual = auth.password;
  delete auth.password;
  if (manual && !password) password = manual;

  if (password) {
    auth.password_hash = await Bun.password.hash(password);
    auth.initialized = true;
    delete auth._generated_password;
  } else if (!auth.password_hash) {
    password = generateSecret();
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

// Only clears the plaintext display copy — password_hash is untouched.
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

// Writes password_hash directly, not through initAuth's explicitPassword param — that param
// is for CORTEX_PASSWORD_OVERRIDE, which re-applies every boot and would silently overwrite
// a Settings change on the next restart if still set (see routes/auth.ts's /auth/password).
export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  if (!(await verifyPassword(currentPassword))) throw new Error("current password is incorrect");
  if (newPassword.length < 8) throw new Error("new password must be at least 8 characters");

  const auth = await loadAuth();
  auth.password_hash = await Bun.password.hash(newPassword);
  delete auth._generated_password;
  await saveAuth(auth);
}

// Avoids a second auth.json read racing initAuth()'s write.
export async function pendingGeneratedPassword(): Promise<string | undefined> {
  const auth = await loadAuth();
  return auth._generated_password;
}
