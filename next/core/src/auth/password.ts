// The login password: generated on first boot and shown on the login page until it is first used.
import type { Store } from "../store/index.ts";
import { generateSecret } from "./secret.ts";

/** Makes sure a password exists; an explicit one (CORTEX_PASSWORD) replaces it on every boot. */
export async function ensurePassword(store: Store, explicit?: string) {
  if (explicit) return store.setHome({ passwordHash: await Bun.password.hash(explicit), generatedPassword: null });
  if (store.home().passwordHash) return;
  const password = generateSecret(12);
  store.setHome({ passwordHash: await Bun.password.hash(password), generatedPassword: password });
}

export async function verifyPassword(store: Store, password: string): Promise<boolean> {
  const hash = store.home().passwordHash;
  return !!hash && Bun.password.verify(password, hash);
}
