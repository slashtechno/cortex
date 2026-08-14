// Opaque bearer tokens backed by SQLite (auth_sessions), not JWT — a session is a row,
// revocation is a DELETE. Only the token's sha256 is ever persisted.
import { createHash, randomBytes } from "node:crypto";
import { db } from "../db/client.ts";
import { loadConfig } from "../config/load.ts";

export type TokenKind = "session" | "trust";

const DEFAULT_SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24h, matches the old system
const TRUST_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function hash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

async function sessionTtlMs(): Promise<number> {
  const minutes = (await loadConfig()).auth?.session_ttl_minutes;
  return minutes ? minutes * 60 * 1000 : DEFAULT_SESSION_TTL_MS;
}

export async function createToken(kind: TokenKind): Promise<{ token: string; expiresAt: string }> {
  const token = randomBytes(32).toString("base64url");
  const ttl = kind === "session" ? await sessionTtlMs() : TRUST_TTL_MS;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttl).toISOString();
  db.query(
    "INSERT INTO auth_sessions (token_hash, kind, created_at, expires_at) VALUES (?, ?, ?, ?)"
  ).run(hash(token), kind, now.toISOString(), expiresAt);
  return { token, expiresAt };
}

export function verifyToken(token: string | undefined, kind: TokenKind): boolean {
  if (!token) return false;
  const row = db
    .query<{ expires_at: string }, [string, string]>(
      "SELECT expires_at FROM auth_sessions WHERE token_hash = ? AND kind = ?"
    )
    .get(hash(token), kind);
  if (!row) return false;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    revokeToken(token);
    return false;
  }
  return true;
}

export function revokeToken(token: string | undefined): void {
  if (!token) return;
  db.query("DELETE FROM auth_sessions WHERE token_hash = ?").run(hash(token));
}

// Best-effort sweep of expired rows — called opportunistically on login,
// not on a timer; nothing depends on this running promptly.
export function sweepExpiredTokens(): void {
  db.query("DELETE FROM auth_sessions WHERE expires_at < ?").run(new Date().toISOString());
}
