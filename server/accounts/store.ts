import { randomUUID } from "node:crypto";
import { changed } from "../changes.ts";
import { db } from "../db.ts";
import { type AgentCommands, type Kind, serviceOf } from "./kinds.ts";

export type Account = {
  id: string;
  user_id: string;
  name: string;
  kind: Kind;
  /** The entry in kinds.ts that it was added from. */
  service: string;
  url: string;
  key: string;
  created_at: number;
  /** What it last said that it offers, as JSON. */
  offer: string | null;
  /** The model that checks commands in Auto. Empty for the session's own, and "nobody" for no check. */
  reviewer: string;
} & AgentCommands;

export const listAccounts = (userId: string) =>
  db.prepare("SELECT * FROM accounts WHERE user_id = ? ORDER BY created_at").all(userId) as Account[];

/** Only finds what belongs to the user, so nobody can work with the plan or key of somebody else. */
export const findAccount = (userId: string, id: string | null) =>
  db.prepare("SELECT * FROM accounts WHERE id = ? AND user_id = ?").get(id, userId) as Account | undefined;

export type NewAccount = Pick<Account, "name" | "service" | "url" | "key"> & Partial<AgentCommands>;

export function addAccount(userId: string, account: NewAccount) {
  const { name, service, url, key } = account;
  const { install = "", command = "", sign_in = "", sign_out = "", ask_mode = "", auto_mode = "" } = account;
  const { kind } = serviceOf(account)!;
  const id = randomUUID().slice(0, 8);
  db.prepare(
    `INSERT INTO accounts (id, user_id, name, kind, service, url, key, install, command, sign_in, sign_out, ask_mode, auto_mode, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    userId,
    name,
    kind,
    service,
    url,
    key,
    install,
    command,
    sign_in,
    sign_out,
    ask_mode,
    auto_mode,
    Date.now(),
  );
  changed(userId, "accounts");
  return findAccount(userId, id)!;
}

export function changeAccount(account: Account) {
  const { id, user_id, name, url, key, reviewer } = account;
  const { install, command, sign_in, sign_out, ask_mode, auto_mode } = account;
  db.prepare(
    "UPDATE accounts SET name = ?, url = ?, key = ?, install = ?, command = ?, sign_in = ?, sign_out = ?, ask_mode = ?, auto_mode = ?, reviewer = ? WHERE id = ?",
  ).run(name, url, key, install, command, sign_in, sign_out, ask_mode, auto_mode, reviewer, id);
  changed(user_id, "accounts");
}

export const saveOffer = (id: string, offer: unknown) =>
  db.prepare("UPDATE accounts SET offer = ? WHERE id = ?").run(JSON.stringify(offer), id);

export function deleteAccount(userId: string, id: string) {
  db.prepare("DELETE FROM accounts WHERE id = ? AND user_id = ?").run(id, userId);
  changed(userId, "accounts");
}

export const offHere = ({ name }: Pick<Account, "name">) =>
  `${name} is off in this box. Turn it on in the settings of the box.`;
