import { randomUUID } from "node:crypto";
import { changed, changes } from "../changes.ts";
import { db } from "../db.ts";
import type { Reports } from "../engines/engine.ts";
import type { ApprovalItem, Item, ItemContent } from "./items.ts";

export type Session = {
  id: string;
  user_id: string;
  title: string;
  box: string;
  folder: string;
  account_id: string | null;
  model: string;
  /** Which of its own modes the agent works in, if it is one that the user added. Null for its usual one. */
  agent_mode: string | null;
  mode: "ask" | "auto";
  /** How hard its model thinks: one of the efforts the agent offers. Null for its usual one. */
  effort: string | null;
  /**
   * background: the agent has replied, and something it started runs on. open: it has replied and stays, because it
   * cannot say whether something still runs.
   */
  state: "idle" | "working" | "background" | "open";
  /** 1 while an approval or a question waits for the user. */
  waiting: number;
  /** 1 when the last thing in the chat is a problem. */
  failed: number;
  seen: number;
  archived: number;
  agent_id: string | null;
  /** The account whose agent has that conversation. */
  agent_account: string | null;
  agent_point: string | null;
  /** A hash of the instructions the agent was last told in a message, if that is how it gets them. */
  told: string | null;
  created_at: number;
  updated_at: number;
};

const select = `
  SELECT *, EXISTS (
    SELECT 1 FROM items
    WHERE session_id = sessions.id AND type IN ('approval', 'question') AND data ->> 'answer' = 'waiting'
  ) AS waiting, coalesce((
    SELECT data ->> 'error' FROM items WHERE session_id = sessions.id ORDER BY id DESC LIMIT 1
  ), 0) AS failed
  FROM sessions`;

export const listSessions = (userId: string) =>
  db.prepare(`${select} WHERE user_id = ? ORDER BY updated_at DESC`).all(userId) as Session[];

/** Finds words in the title or in what was said, newest first. */
export const searchSessions = (userId: string, words: string) =>
  db
    .prepare(
      `${select} WHERE user_id = :userId AND (instr(lower(title), lower(:words)) OR EXISTS (
         SELECT 1 FROM items WHERE session_id = sessions.id AND type IN ('user', 'text')
         AND instr(lower(data ->> 'text'), lower(:words))))
       ORDER BY updated_at DESC`,
    )
    .all({ userId, words }) as Session[];

export const unfinishedSessions = () =>
  db.prepare(`${select} WHERE state IN ('working', 'background')`).all() as Session[];

/** After a restart no agent is open. */
export const closeAll = () => db.exec("UPDATE sessions SET state = 'idle' WHERE state = 'open'");

export const findSession = (id: string) =>
  db.prepare(`${select} WHERE id = ?`).get(id) as Session | undefined;

export function getSession(id: string): Session {
  const session = findSession(id);
  if (!session) throw new Error("That session no longer exists");
  return session;
}

/** The boxes that have sessions which are not archived, for each user. */
export function boxesInUse() {
  const rows = db.prepare("SELECT DISTINCT user_id, box FROM sessions WHERE archived = 0").all() as Session[];
  const boxes = Map.groupBy(rows, ({ user_id }) => user_id);
  return new Map([...boxes].map(([userId, rows]) => [userId, rows.map(({ box }) => box)]));
}

export type NewSession = Pick<
  Session,
  "user_id" | "title" | "box" | "folder" | "account_id" | "model" | "mode"
> & { agent_mode?: string | null };

export function addSession(session: NewSession): Session {
  const id = randomUUID().slice(0, 8);
  const now = Date.now();
  db.prepare(
    `INSERT INTO sessions (id, user_id, title, box, folder, account_id, model, agent_mode, mode, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    session.user_id,
    session.title,
    session.box,
    session.folder,
    session.account_id,
    session.model,
    session.agent_mode ?? null,
    session.mode,
    now,
    now,
  );
  changed(session.user_id, "sessions");
  return getSession(id);
}

/** Changes some columns of a session. Their names come from code, never from a request. */
export function updateSession(id: string, columns: Partial<Omit<Session, "id" | "waiting" | "failed">>) {
  const names = Object.keys(columns);
  db.prepare(`UPDATE sessions SET ${names.map((name) => `${name} = ?`).join(", ")} WHERE id = ?`).run(
    ...Object.values(columns),
    id,
  );
  changed(getSession(id).user_id, "sessions");
}

/**
 * For a session whose agent cannot open its conversation any more: the next one gets the chat as text. The points
 * in the old conversation go too, or an edit would go back to one of them.
 */
export function forgetConversation(id: string, columns: Parameters<typeof updateSession>[1] = {}) {
  db.prepare(
    "UPDATE items SET data = json_remove(data, '$.point') WHERE session_id = ? AND type = 'text'",
  ).run(id);
  updateSession(id, { ...columns, agent_id: null, agent_point: null, told: null });
}

/** For a session whose copies for undoing are gone. */
export const forgetSnapshots = (id: string) =>
  db
    .prepare("UPDATE items SET data = json_remove(data, '$.snapshot') WHERE session_id = ? AND type = 'user'")
    .run(id);

/** Gives a session to another box, which has neither the agent's conversation nor the copies for undoing. */
export function moveSession({ id, box }: Session, to: string) {
  forgetConversation(id, { box: to });
  forgetSnapshots(id);
  addItem(id, { type: "note", data: { text: `Moved from ${box} to ${to}.` } });
}

export function deleteSession(id: string) {
  const { user_id } = getSession(id);
  db.prepare("DELETE FROM sessions WHERE id = ?").run(id);
  changed(user_id, "sessions");
}

/** Keeps what the agent said about itself, in place of what it said about the same before. */
export function saveReports(id: string, reports: Partial<Reports>) {
  for (const [name, value] of Object.entries(reports))
    db.prepare("INSERT OR REPLACE INTO reports (session_id, name, value) VALUES (?, ?, ?)").run(
      id,
      name,
      JSON.stringify(value),
    );
  changed(getSession(id).user_id, `reports/${id}`);
}

export function reportsOf(id: string): Partial<Reports> {
  const rows = db.prepare("SELECT name, value FROM reports WHERE session_id = ?").all(id);
  return Object.fromEntries(rows.map(({ name, value }) => [name, JSON.parse(value as string)]));
}

/** What the agent before said, or only what depends on its model. */
export function forgetReports(id: string) {
  db.prepare("DELETE FROM reports WHERE session_id = ?").run(id);
  changed(getSession(id).user_id, `reports/${id}`);
}

// ---- the rows of a chat ----

type Row = Omit<Item, "data"> & { data: string };
const parse = (row: Row) => ({ ...row, data: JSON.parse(row.data) }) as Item;

export const listItems = (sessionId: string) =>
  (db.prepare("SELECT * FROM items WHERE session_id = ? ORDER BY id").all(sessionId) as Row[]).map(parse);

/** Those that Cortex was doing when it was last stopped. */
export const interruptedApprovals = () =>
  (db.prepare("SELECT * FROM items WHERE type = 'approval' AND data ->> 'doing'").all() as Row[]).map(
    parse,
  ) as ApprovalItem[];

/** The approvals about sites in a user's own browser that wait for an answer. An archived session is left in peace. */
export function waitingSites(connection: string) {
  const rows = db
    .prepare(
      // Questions have no site. They are named here because the index is about both.
      `SELECT * FROM items WHERE type IN ('approval', 'question') AND data ->> 'answer' = 'waiting'
       AND data ->> '$.site.connection' = ? AND session_id IN (SELECT id FROM sessions WHERE archived = 0)`,
    )
    .all(connection) as Row[];
  return rows.map(parse) as ApprovalItem[];
}

export function getItem(id: number): Item {
  const row = db.prepare("SELECT * FROM items WHERE id = ?").get(id) as Row | undefined;
  if (!row) throw new Error("That is no longer in the chat");
  return parse(row);
}

export function addItem<Content extends ItemContent>(sessionId: string, content: Content): Item & Content {
  const { lastInsertRowid } = db
    .prepare("INSERT INTO items (session_id, type, data, created_at) VALUES (?, ?, ?, ?)")
    .run(sessionId, content.type, JSON.stringify(content.data), Date.now());
  const item = getItem(Number(lastInsertRowid));
  tell(item);
  return item as Item & Content;
}

export function saveItem(item: Item) {
  db.prepare("UPDATE items SET data = ? WHERE id = ?").run(JSON.stringify(item.data), item.id);
  tell(item);
}

export const saveAnswer = (item: ApprovalItem, answer: ApprovalItem["data"]["answer"]) =>
  saveItem({ ...item, data: { ...item.data, answer } });

/** The session that already has the message of this name, if any. */
export const findSent = (userId: string, key: string) =>
  db
    .prepare(
      `SELECT session_id FROM items JOIN sessions ON sessions.id = session_id
       WHERE type = 'user' AND data ->> 'key' = ? AND user_id = ?`,
    )
    .get(key, userId)?.session_id as string | undefined;

/** Removes a row of the chat and all that follow it. */
export function cutItems(sessionId: string, fromId: number) {
  db.prepare("DELETE FROM items WHERE session_id = ? AND id >= ?").run(sessionId, fromId);
  changed(getSession(sessionId).user_id, `items/${sessionId}`);
}

function tell(item: Item) {
  const { user_id } = db.prepare("SELECT user_id FROM sessions WHERE id = ?").get(item.session_id) as Session;
  changes.emit("change", user_id, { item });
  if (item.type === "approval" || item.type === "question") changed(user_id, "sessions"); // whether one waits is part of the session
}

/** What a session is called until its agent has thought of something better. */
export function titleFrom(text: string) {
  const line = text.split("\n")[0]!;
  return line.length <= 60 ? line : `${line.slice(0, 60).replace(/\s+\S*$/, "")}…`;
}
