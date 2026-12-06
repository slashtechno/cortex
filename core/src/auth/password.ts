// The login password. Only its hash is stored; a generated one is written once to a 0600 file in the data folder.
import { rmSync, writeFileSync } from "node:fs";
import type { Store } from "../store/index.ts";
import { generateSecret } from "./secret.ts";

/** Makes sure a password exists; an explicit one (CORTEX_PASSWORD) replaces it on every boot. Returns true when one was generated. */
export async function ensurePassword(store: Store, file: string, explicit?: string): Promise<boolean> {
  if (explicit) {
    store.setHome({ passwordHash: await Bun.password.hash(explicit) });
    rmSync(file, { force: true });
    return false;
  }
  if (store.home().passwordHash) return false;
  await resetPassword(store, file);
  return true;
}

/** A new random password: hash stored, plaintext written to `file`, every device signed out. Returns the plaintext once. */
export async function resetPassword(store: Store, file: string): Promise<string> {
  // 16 random bytes: 128 bits, 22 base64url characters.
  const password = generateSecret(16);
  const hash = await Bun.password.hash(password);
  writeFileSync(file, `${password}\n`, { mode: 0o600 });
  store.tx(() => {
    store.setHome({ passwordHash: hash });
    store.deleteDevices();
  });
  return password;
}

/** Sets a password the owner chose, of any length, and signs out every device but `keep`; the generated-password file goes. */
export async function setPassword(store: Store, password: string, o: { file?: string; keep?: string } = {}) {
  if (!password) throw new Error("The password cannot be empty.");
  const hash = await Bun.password.hash(password);
  store.tx(() => {
    store.setHome({ passwordHash: hash });
    store.deleteDevices(o.keep);
  });
  if (o.file) rmSync(o.file, { force: true });
}

export async function verifyPassword(store: Store, password: string): Promise<boolean> {
  const hash = store.home().passwordHash;
  return !!hash && Bun.password.verify(password, hash);
}
