// PBKDF2-HMAC-SHA256 for the key, AES-256-GCM per value. A sealed value is base64 of nonce || ciphertext || tag.
import { createCipheriv, createDecipheriv, pbkdf2Sync, randomBytes } from "node:crypto";

const NONCE = 12;
const TAG = 16;

export const deriveKey = (password: string, salt: Buffer, iterations: number): Buffer => pbkdf2Sync(password, salt, iterations, 32, "sha256");

export function seal(key: Buffer, text: string): string {
  const nonce = randomBytes(NONCE);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([nonce, body, cipher.getAuthTag()]).toString("base64");
}

/** Throws when the key is wrong or the value was changed. */
export function unseal(key: Buffer, sealed: string): string {
  const blob = Buffer.from(sealed, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, blob.subarray(0, NONCE));
  decipher.setAuthTag(blob.subarray(blob.length - TAG));
  return Buffer.concat([decipher.update(blob.subarray(NONCE, blob.length - TAG)), decipher.final()]).toString("utf8");
}
