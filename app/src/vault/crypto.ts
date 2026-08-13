// Exact format ported from src/cortex/kernel_service/vault_crypto.py, verified
// against the live data/vault.json.enc before this was written (see
// claude-plans/wise-napping-island.md's Context section): PBKDF2-HMAC-SHA256,
// 600,000 iterations (OWASP 2023 minimum), 32-byte derived key, AES-256-GCM.
// Blob layout: 16-byte salt || 12-byte nonce || ciphertext (auth tag appended
// by node:crypto's GCM implementation, same as Python cryptography's AESGCM).
import { pbkdf2Sync, randomBytes, createCipheriv, createDecipheriv } from "node:crypto";

const ITERATIONS = 600_000;
const KEY_LENGTH = 32;
const SALT_LENGTH = 16;
const NONCE_LENGTH = 12;

function deriveKey(password: string, salt: Buffer): Buffer {
  return pbkdf2Sync(password, salt, ITERATIONS, KEY_LENGTH, "sha256");
}

export function encrypt(secrets: Record<string, string>, password: string): Buffer {
  if (!password) throw new Error("vault password not set");
  const salt = randomBytes(SALT_LENGTH);
  const nonce = randomBytes(NONCE_LENGTH);
  const key = deriveKey(password, salt);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(secrets), "utf-8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([salt, nonce, ciphertext, authTag]);
}

export function decrypt(blob: Buffer, password: string): Record<string, string> {
  if (!password) throw new Error("vault password not set");
  const salt = blob.subarray(0, SALT_LENGTH);
  const nonce = blob.subarray(SALT_LENGTH, SALT_LENGTH + NONCE_LENGTH);
  const authTag = blob.subarray(blob.length - 16);
  const ciphertext = blob.subarray(SALT_LENGTH + NONCE_LENGTH, blob.length - 16);

  const key = deriveKey(password, salt);
  const decipher = createDecipheriv("aes-256-gcm", key, nonce);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return JSON.parse(plaintext.toString("utf-8"));
}
