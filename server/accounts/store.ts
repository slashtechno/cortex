import { randomUUID } from "node:crypto";
import { changed } from "../changes.ts";
import { db } from "../db.ts";
import type { AgentCommands, Kind } from "./kinds.ts";

export type Account = {
  id: string;
  user_id: string;
  name: string;
  kind: Kind;
  url: string;
  key: string;
  created_at: number;
  /** What it last said that it offers, as JSON. */
  offer: string | null;
  /** The model that checks commands in Auto. Empty for the session's own. */
  reviewer: string;
} & AgentCommands;

export const listAccounts = (userId: string) =>
  db.prepare("SELECT * FROM accounts WHERE user_id = ? ORDER BY created_at").all(userId) as Account[];

/** Only finds what belongs to the user, so nobody can work with the plan or key of somebody else. */
export const findAccount = (userId: string, id: string | null) =>
  db.prepare("SELECT * FROM accounts WHERE id = ? AND user_id = ?").get(id, userId) as Account | undefined;

export type NewAccount = Pick<Account, "name" | "kind" | "url" | "key"> & Partial<AgentCommands>;

export function addAccount(userId: string, account: NewAccount) {
  const { name, kind, url, key, install = "", command = "", sign_in = "" } = account;
  const id = randomUUID().slice(0, 8);
  db.prepare(
    `INSERT INTO accounts (id, user_id, name, kind, url, key, install, command, sign_in, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, userId, name, kind, url.replace(/\/+$/, ""), key, install, command, sign_in, Date.now());
  changed(userId, "accounts");
  return findAccount(userId, id)!;
}

export function changeAccount({ id, user_id, name, url, key, install, command, sign_in, reviewer }: Account) {
  db.prepare(
    "UPDATE accounts SET name = ?, url = ?, key = ?, install = ?, command = ?, sign_in = ?, reviewer = ? WHERE id = ?",
  ).run(name, url.replace(/\/+$/, ""), key, install, command, sign_in, reviewer, id);
  changed(user_id, "accounts");
}

export const saveOffer = (id: string, offer: unknown) =>
  db.prepare("UPDATE accounts SET offer = ? WHERE id = ?").run(JSON.stringify(offer), id);

export function deleteAccount(userId: string, id: string) {
  db.prepare("DELETE FROM accounts WHERE id = ? AND user_id = ?").run(id, userId);
  changed(userId, "accounts");
}
