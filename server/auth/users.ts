import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { db } from "../db.ts";

export type User = {
  id: string;
  name: string;
  admin: number;
  password: string;
  totp: string;
  created_at: number;
};

const day = 24 * 60 * 60 * 1000;

export const listUsers = () => db.prepare("SELECT * FROM users ORDER BY created_at").all() as User[];

export const getUser = (id: string) =>
  db.prepare("SELECT * FROM users WHERE id = ?").get(id) as User | undefined;

export const userByName = (name: string) =>
  db.prepare("SELECT * FROM users WHERE name = ?").get(name) as User | undefined;

/** Adds somebody who cannot sign in yet. They choose their password with an invitation. */
export function addUser(name: string, admin = false): User {
  const id = randomUUID().slice(0, 8);
  db.prepare("INSERT INTO users (id, name, admin, created_at) VALUES (?, ?, ?, ?)").run(
    id,
    name,
    Number(admin),
    Date.now(),
  );
  return getUser(id)!;
}

export const deleteUser = (id: string) => db.prepare("DELETE FROM users WHERE id = ?").run(id);

export const setName = (id: string, name: string) =>
  db.prepare("UPDATE users SET name = ? WHERE id = ?").run(name, id);

export const setTotp = (id: string, secret: string) =>
  db.prepare("UPDATE users SET totp = ? WHERE id = ?").run(secret, id);

// ---- passwords ----

const derive = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;

export async function setPassword(id: string, password: string) {
  const salt = randomBytes(16);
  const hash = await derive(password, salt, 32);
  const stored = `${salt.toString("base64")}:${hash.toString("base64")}`;
  db.prepare("UPDATE users SET password = ? WHERE id = ?").run(stored, id);
}

export async function checkPassword(user: User | undefined, password: string): Promise<boolean> {
  // Work just as hard for an unknown name, so the time taken does not say which names exist.
  const [salt = "", hash = ""] = (user?.password || "AAAA:AAAA").split(":");
  const expected = Buffer.from(hash, "base64");
  const actual = await derive(password, Buffer.from(salt, "base64"), 32);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

// ---- tokens ----

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

const lifetimes = { login: 90 * day, invite: 7 * day };

/** Makes a secret for a browser or a link. Only its hash is kept. */
export function issueToken(userId: string, kind: keyof typeof lifetimes, label = ""): string {
  const token = randomBytes(24).toString("base64url");
  const now = Date.now();
  db.prepare("DELETE FROM tokens WHERE expires_at < ?").run(now);
  db.prepare(
    "INSERT INTO tokens (hash, user_id, kind, label, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(hashToken(token), userId, kind, label, now + lifetimes[kind], now);
  return token;
}

export const userForToken = (token: string, kind: keyof typeof lifetimes) =>
  db
    .prepare(
      `SELECT users.* FROM tokens JOIN users ON users.id = user_id
       WHERE hash = ? AND kind = ? AND expires_at > ?`,
    )
    .get(hashToken(token), kind, Date.now()) as User | undefined;

export const listDevices = (userId: string, current: string) =>
  (
    db
      .prepare(
        "SELECT hash, label, created_at FROM tokens WHERE user_id = ? AND kind = 'login' ORDER BY created_at",
      )
      .all(userId) as { hash: string; label: string; created_at: number }[]
  ).map(({ hash, ...device }) => ({
    id: hash.slice(0, 16),
    current: hash === hashToken(current),
    ...device,
  }));

export const signOutDevice = (userId: string, id: string) =>
  db
    .prepare("DELETE FROM tokens WHERE user_id = ? AND kind = 'login' AND substr(hash, 1, 16) = ?")
    .run(userId, id);

export const revokeToken = (token: string) =>
  db.prepare("DELETE FROM tokens WHERE hash = ?").run(hashToken(token));

export const revokeTokens = (userId: string) =>
  db.prepare("DELETE FROM tokens WHERE user_id = ?").run(userId);
