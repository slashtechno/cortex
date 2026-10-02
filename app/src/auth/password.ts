// Password hashing via Bun.password (argon2id by default).
import { randomBytes } from "node:crypto";
import { loadAuth, saveAuth } from "./store.ts";

// Also used by config/secrets.ts to generate CORTEX_VAULT_PASSWORD and EXEC_TOKEN.
export function generateSecret(byteLength = 16): string {
  return randomBytes(byteLength).toString("base64url");
}

export interface InitResult {
  password: string;
  wasGenerated: boolean;
}

// Idempotent per boot: mints a random password once and reuses it on later calls.
export async function initAuth(explicitPassword?: string): Promise<InitResult> {
  const auth = await loadAuth();
  let wasGenerated = false;
  let password = explicitPassword;

  // A hand-set auth.json password is hashed in and deleted; unlike an env override it applies once.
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

// Writes password_hash directly: initAuth's explicitPassword is CORTEX_PASSWORD_OVERRIDE, which
// re-applies every boot and would overwrite a Settings change.
export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  if (!(await verifyPassword(currentPassword))) throw new Error("current password is incorrect");
  if (newPassword.length < 8) throw new Error("new password must be at least 8 characters");

  const auth = await loadAuth();
  auth.password_hash = await Bun.password.hash(newPassword);
  delete auth._generated_password;
  await saveAuth(auth);
}

// The generated password still awaiting its first login, if any.
export async function pendingGeneratedPassword(): Promise<string | undefined> {
  const auth = await loadAuth();
  return auth._generated_password;
}
