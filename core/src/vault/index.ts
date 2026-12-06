// The vault: values sealed at rest with a key derived once from the vault password, and the shell secrets built on it.
import { randomBytes } from "node:crypto";
import type { Store } from "../store/index.ts";
import { deriveKey, seal, unseal } from "./crypto.ts";

export { createSecrets, SecretRefused, type Secrets } from "./secrets.ts";

export type Vault = { seal(text: string): string; open(sealed: string): string };

export class WrongVaultPassword extends Error {}

/** OWASP's 2023 minimum for PBKDF2-HMAC-SHA256. */
export const ITERATIONS = 600_000;
const CHECK = "cortex-vault";

/** The first open writes the header on the home row; later opens must use the same password. */
export function openVault(store: Store, password: string, iterations = ITERATIONS): Vault {
  if (!password) throw new Error("The vault password is empty.");
  const h = store.home();
  if (!h.vaultSalt) {
    const salt = randomBytes(16);
    const key = deriveKey(password, salt, iterations);
    store.setHome({ vaultSalt: salt.toString("base64"), vaultIterations: iterations, vaultCheck: seal(key, CHECK) });
    return vaultWith(key);
  }
  const key = deriveKey(password, Buffer.from(h.vaultSalt, "base64"), h.vaultIterations ?? ITERATIONS);
  try {
    if (unseal(key, h.vaultCheck ?? "") !== CHECK) throw new Error();
  } catch {
    throw new WrongVaultPassword("The vault password does not match this data folder. Set CORTEX_VAULT_PASSWORD to the one it was created with.");
  }
  return vaultWith(key);
}

const vaultWith = (key: Buffer): Vault => ({ seal: (text) => seal(key, text), open: (sealed) => unseal(key, sealed) });
