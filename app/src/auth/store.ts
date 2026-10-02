// auth.json holds the password hash, TOTP secret and recovery code hashes. It lives in `data/`,
// which `exec` never mounts, so agent-directed shell cannot read or forge it.
import { dataPath } from "../config/paths.ts";
import { readIfExists, writeAtomic } from "../lib/atomicFile.ts";

export interface AuthStore {
  // Set by hand: the next boot hashes it into password_hash and deletes it.
  password?: string;
  password_hash?: string;
  _generated_password?: string;
  initialized?: boolean;
  totp_secret?: string;
  totp_enabled?: boolean;
  recovery_code_hashes?: string[];
}

const AUTH_PATH = dataPath("CORTEX_AUTH_PATH", "auth.json");

export async function loadAuth(): Promise<AuthStore> {
  const text = await readIfExists(AUTH_PATH, "utf-8");
  return text === null ? {} : JSON.parse(text);
}

export async function saveAuth(auth: AuthStore): Promise<void> {
  await writeAtomic(AUTH_PATH, JSON.stringify(auth, null, 2), { mode: 0o600 });
}
