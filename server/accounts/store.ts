import { randomUUID } from "node:crypto";
import { changed } from "../changes.ts";
import { db } from "../db.ts";
import type { Kind } from "./kinds.ts";

export type Account = {
  id: string;
  user_id: string;
  name: string;
  kind: Kind;
  url: string;
  key: string;
  created_at: number;
};

export const listAccounts = (userId: string) =>
  db.prepare("SELECT * FROM accounts WHERE user_id = ? ORDER BY created_at").all(userId) as Account[];

/** Only finds what belongs to the user, so nobody can work with the plan or key of somebody else. */
export const getAccount = (userId: string, id: string | null) =>
  db.prepare("SELECT * FROM accounts WHERE id = ? AND user_id = ?").get(id, userId) as Account | undefined;

export type NewAccount = Pick<Account, "name" | "kind" | "url" | "key">;

export function addAccount(userId: string, { name, kind, url, key }: NewAccount) {
  const id = randomUUID().slice(0, 8);
  db.prepare(
    "INSERT INTO accounts (id, user_id, name, kind, url, key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).run(id, userId, name, kind, url.replace(/\/+$/, ""), key, Date.now());
  changed(userId, "accounts");
  return getAccount(userId, id)!;
}

export function renameAccount(userId: string, id: string, name: string) {
  db.prepare("UPDATE accounts SET name = ? WHERE id = ? AND user_id = ?").run(name, id, userId);
  changed(userId, "accounts");
}

export function deleteAccount(userId: string, id: string) {
  db.prepare("DELETE FROM accounts WHERE id = ? AND user_id = ?").run(id, userId);
  changed(userId, "accounts");
}
