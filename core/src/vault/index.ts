// The vault: values sealed at rest with a key derived from the secrets key, which is in one place: CORTEX_SECRETS_KEY or data/secrets-key.
import { hkdfSync, randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Store, VaultHeader } from "../store/index.ts";
import { deriveKey, seal, unseal } from "./crypto.ts";

export { createSecrets, SecretRefused, type Secrets } from "./secrets.ts";

export type Vault = { seal(text: string): string; open(sealed: string): string; subkey(info: string): Buffer };

export class WrongSecretsKey extends Error {}
/** Core cannot open its saved keys and tokens with what it was given; it does not start. */
export class SecretsKeyRefused extends Error {}

/** OWASP's 2023 minimum for PBKDF2-HMAC-SHA256. */
const ITERATIONS = 600_000;
const CHECK = "cortex-vault";

const vaultWith = (key: Buffer): Vault => ({
  seal: (text) => seal(key, text),
  open: (sealed) => unseal(key, sealed),
  subkey: (info) => Buffer.from(hkdfSync("sha256", key, "", info, 32)),
});

/** A new header for a key: a fresh salt and a check value sealed with it. */
function headerFor(secret: string, iterations: number): { key: Buffer; header: VaultHeader } {
  const salt = randomBytes(16);
  const key = deriveKey(secret, salt, iterations);
  return { key, header: { vaultSalt: salt.toString("base64"), vaultIterations: iterations, vaultCheck: seal(key, CHECK) } };
}

/** The derived key when `secret` opens the header; null when it does not. */
export function keyFor(header: VaultHeader, secret: string): Buffer | null {
  const key = deriveKey(secret, Buffer.from(header.vaultSalt, "base64"), header.vaultIterations ?? ITERATIONS);
  try {
    return unseal(key, header.vaultCheck ?? "") === CHECK ? key : null;
  } catch {
    return null;
  }
}

const headerOf = (store: Store): VaultHeader | null => {
  const h = store.home();
  return h.vaultSalt ? { vaultSalt: h.vaultSalt, vaultIterations: h.vaultIterations, vaultCheck: h.vaultCheck } : null;
};

/** The first open writes the header on the home row; later opens must use the same key. */
export function openVault(store: Store, secret: string, iterations = ITERATIONS): Vault {
  if (!secret) throw new Error("The secrets key is empty.");
  const header = headerOf(store);
  if (!header) {
    const fresh = headerFor(secret, iterations);
    store.setHome(fresh.header);
    return vaultWith(fresh.key);
  }
  const key = keyFor(header, secret);
  if (!key) throw new WrongSecretsKey("This secrets key does not open this data folder's saved keys and tokens.");
  return vaultWith(key);
}

const read = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").trim() || null : null);

/**
 * Where the key is, applied at every start. CORTEX_SECRETS_KEY, when set, is the key: a key file beside it is removed, and when
 * only that file opens the data, everything is sealed again under the variable first. Without it, the file is the key, generated
 * for a fresh data folder only. Anything else refuses, and writes no file.
 */
export function resolveKey(o: { store: Store; env?: string | undefined; file: string; iterations?: number }): { vault: Vault; inData: boolean; notes: string[] } {
  const iterations = o.iterations ?? ITERATIONS;
  const env = o.env?.trim() || null;
  const fromFile = read(o.file);
  const header = headerOf(o.store);
  const notes: string[] = [];
  const dropFile = () => rmSync(o.file, { force: true });

  if (!header) {
    if (env) {
      dropFile();
      return { vault: openVault(o.store, env, iterations), inData: false, notes };
    }
    const secret = fromFile ?? randomBytes(32).toString("base64url");
    if (!fromFile) writeFileSync(o.file, secret, { mode: 0o600 });
    return { vault: openVault(o.store, secret, iterations), inData: true, notes };
  }

  if (env) {
    const key = keyFor(header, env);
    if (key) {
      if (fromFile) notes.push("Removed the secrets-key file: CORTEX_SECRETS_KEY is the key.");
      dropFile();
      return { vault: vaultWith(key), inData: false, notes };
    }
    const old = fromFile ? keyFor(header, fromFile) : null;
    if (old) {
      const fresh = headerFor(env, iterations);
      o.store.reseal((v) => seal(fresh.key, unseal(old, v)), fresh.header);
      dropFile();
      notes.push("The secrets key is now CORTEX_SECRETS_KEY. The secrets-key file was removed; backups made before still hold it.");
      return { vault: vaultWith(fresh.key), inData: false, notes };
    }
    throw new SecretsKeyRefused(
      "CORTEX_SECRETS_KEY does not open this data folder's saved keys and tokens. Set it to the key this data last ran with, or run `cortex secrets forget` and add them again.",
    );
  }

  const key = fromFile ? keyFor(header, fromFile) : null;
  if (key) return { vault: vaultWith(key), inData: true, notes };
  throw new SecretsKeyRefused(
    "This data folder's saved keys and tokens need their key. Set CORTEX_SECRETS_KEY to the one it last ran with, or put its secrets-key file back in the data folder, or run `cortex secrets forget` and add them again.",
  );
}

/** What a restored database's saved keys and tokens open with, for the restore to say before the next start does. */
export function keyOutcome(header: VaultHeader | null, o: { env?: string | undefined; file: string | null }): string | null {
  if (!header) return null;
  const env = o.env?.trim() || null;
  if (o.file && keyFor(header, o.file)) return env ? "The backup carries its secrets key; CORTEX_SECRETS_KEY replaces it on the next start." : "The backup carries its secrets key.";
  if (env && keyFor(header, env)) return "The backup has no secrets key; CORTEX_SECRETS_KEY opens it.";
  return "Nothing here opens this backup's saved keys and tokens. Start Cortex with the CORTEX_SECRETS_KEY it was made with, or run `cortex secrets forget` and add them again.";
}
