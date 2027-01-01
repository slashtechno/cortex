import { randomUUID } from "node:crypto";
import type {
  OAuthDiscoveryState,
  StoredOAuthClientInformation,
  StoredOAuthTokens,
} from "@modelcontextprotocol/client";
import { changed } from "../changes.ts";
import { db } from "../db.ts";

/** What each kind needs to know. secret is the password, or the calendar's link, which is as good as one. */
export type MailData = {
  address: string;
  /** The name others see beside the address. */
  sender: string;
  user: string;
  secret: string;
  imap: string;
  smtp: string;
  /** The folders agents may use, or null for all of them. */
  folders: string[] | null;
};
export type CalendarData = { secret: string };
/** secret is in the link that the extension connects to. */
export type BrowserData = { secret: string };
export type McpData = {
  url: string;
  /** A token the user pasted. Without one, oauth holds what signing in on the server's own page gave. */
  secret: string;
  /** An app the user created there, for a server where Cortex cannot register itself. */
  client?: { client_id: string; client_secret?: string };
  oauth: {
    redirect?: string;
    client?: StoredOAuthClientInformation;
    tokens?: StoredOAuthTokens;
    ends?: number;
    /** Where the server said to sign in. */
    found?: OAuthDiscoveryState;
    state?: string;
    verifier?: string;
  };
  /** What the server listed last. */
  tools: { name: string; title?: string; description: string; schema: object; reads: boolean }[];
};
type Kinds =
  | { kind: "mail"; data: MailData }
  | { kind: "calendar"; data: CalendarData }
  | { kind: "browser"; data: BrowserData }
  | { kind: "mcp"; data: McpData };

/** What the user chose for a tool. Without a choice, the tool itself says how it starts out. */
export type Rule = "off" | "ask" | "allow";

type Row = { id: string; user_id: string; name: string; rules: Record<string, Rule>; created_at: number };
export type Connection = Row & Kinds;
export type NewConnection = Pick<Row, "name"> & Kinds;

const read = (row: Record<string, unknown>) =>
  ({
    ...row,
    data: JSON.parse(row.data as string),
    rules: JSON.parse(row.rules as string),
  }) as Connection;

export const listConnections = (userId: string) =>
  db.prepare("SELECT * FROM connections WHERE user_id = ? ORDER BY created_at").all(userId).map(read);

export function getConnection(userId: string, id: string): Connection {
  const row = db.prepare("SELECT * FROM connections WHERE id = ? AND user_id = ?").get(id, userId);
  if (!row) throw new Error("That connection was removed");
  return read(row);
}

/** Finds the browser that knows this secret, whoever it belongs to. */
export function findBrowser(secret: string): Connection | undefined {
  const row = db
    .prepare("SELECT * FROM connections WHERE kind = 'browser' AND data ->> 'secret' = ?")
    .get(secret);
  return row && read(row);
}

export function addConnection(userId: string, { name, kind, data }: NewConnection) {
  const id = randomUUID().slice(0, 8);
  db.prepare(
    "INSERT INTO connections (id, user_id, name, kind, data, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(id, userId, name, kind, JSON.stringify(data), Date.now());
  changed(userId, "connections");
  return id;
}

export function saveConnection({ id, user_id, name, data, rules }: Connection) {
  db.prepare("UPDATE connections SET name = ?, data = ?, rules = ? WHERE id = ? AND user_id = ?").run(
    name,
    JSON.stringify(data),
    JSON.stringify(rules),
    id,
    user_id,
  );
  changed(user_id, "connections");
}

export function removeConnection(userId: string, id: string) {
  db.prepare("DELETE FROM connections WHERE id = ? AND user_id = ?").run(id, userId);
  changed(userId, "connections");
}
