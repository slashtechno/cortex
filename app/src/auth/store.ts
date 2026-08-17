// Flat auth.json — config-shaped (password hash, TOTP secret, recovery code
// hashes), like the vault, not run-state. Lives in `data/`, which `exec`
// never mounts (only a workspace volume — see docker-compose.yml), so
// nothing agent-directed can read or forge it.
import { mkdir, readFile, rename, writeFile, chmod } from "node:fs/promises";
import { dirname } from "node:path";
import { repoPath } from "../config/paths.ts";

export interface AuthStore {
  // One-time manual override: set this key by hand (or have an older
  // version write it) and the next boot hashes it in and deletes it.
  password?: string;
  password_hash?: string;
  _generated_password?: string;
  initialized?: boolean;
  totp_secret?: string;
  totp_enabled?: boolean;
  recovery_code_hashes?: string[];
}

const AUTH_PATH = process.env.CORTEX_AUTH_PATH ?? repoPath("data/auth.json");

export async function loadAuth(): Promise<AuthStore> {
  try {
    return JSON.parse(await readFile(AUTH_PATH, "utf-8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw err;
  }
}

// Atomic (temp + rename) so a crash mid-write never leaves a truncated file.
export async function saveAuth(auth: AuthStore): Promise<void> {
  await mkdir(dirname(AUTH_PATH), { recursive: true });
  const tmp = `${AUTH_PATH}.tmp`;
  await writeFile(tmp, JSON.stringify(auth, null, 2));
  await chmod(tmp, 0o600);
  await rename(tmp, AUTH_PATH);
}
