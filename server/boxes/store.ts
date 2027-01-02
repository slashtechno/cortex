// What the user chose for a box: what Cortex lets in and out of it. How a session works is the session's own.
import { changed } from "../changes.ts";
import { db } from "../db.ts";
import type { Defaults } from "../sessions/defaults.ts";
import { forgetConversation, listSessions } from "../sessions/store.ts";

export type Choices = {
  /** Whether git there can use the user's keys. */
  git: boolean;
  /** Whether its agents get the memories and skills in Settings, and can suggest more. */
  memories: boolean;
  /** Contact with sessions in other boxes. To ask is about sending a message: reading is then allowed. */
  others: "off" | "ask" | "allow";
  /** Connections and API keys its agents cannot use, by id. */
  without: string[];
  /** How long an agent that cannot say what it still runs stays open after its last word, in minutes. */
  quiet: number;
  /** What new sessions there start with, where that differs from Settings. */
  start: Defaults;
};

const usual: Choices = { git: true, memories: true, others: "off", without: [], quiet: 60, start: {} };

export function choicesOf(userId: string, box: string): Choices {
  const row = db.prepare("SELECT choices FROM boxes WHERE user_id = ? AND name = ?").get(userId, box);
  return row ? { ...usual, ...JSON.parse(row.choices as string) } : usual;
}

export function saveChoices(userId: string, box: string, choices: Choices) {
  db.prepare(
    `INSERT INTO boxes (user_id, name, choices) VALUES (?, ?, ?)
     ON CONFLICT (user_id, name) DO UPDATE SET choices = excluded.choices`,
  ).run(userId, box, JSON.stringify(choices));
  changed(userId, "boxes");
}

/** What sessions in two boxes may do with each other. The stricter decides. Within a box they share everything anyway. */
export function contact(userId: string, from: string, to: string): Choices["others"] {
  if (from === to) return "allow";
  const both = [from, to].map((box) => choicesOf(userId, box).others);
  return both.includes("off") ? "off" : both.includes("ask") ? "ask" : "allow";
}

// ---- boxes that are gone ----

const ofBox = "user_id = :userId AND box = :name";
const schedulesOfBox = `user_id = :userId AND (start ->> 'box' = :name
  OR session_id IN (SELECT id FROM sessions WHERE ${ofBox}))`;

/** The boxes Cortex keeps something of: settings, sessions or schedules. */
export const knownBoxes = (userId: string) =>
  db
    .prepare(
      `SELECT name FROM boxes WHERE user_id = :userId UNION SELECT box FROM sessions WHERE user_id = :userId
       UNION SELECT start ->> 'box' FROM schedules WHERE user_id = :userId AND start IS NOT NULL ORDER BY 1`,
    )
    .all({ userId })
    .map(({ name }) => name as string);

/** Remembers a box by its host key. False if the name belonged to another box, which is then set aside. */
export function recognize(userId: string, name: string, hostKey: string): boolean {
  const row = db.prepare("SELECT host_key FROM boxes WHERE user_id = ? AND name = ?").get(userId, name);
  if (row?.host_key === hostKey) return true;
  if (row?.host_key) setAside(userId, name);
  db.prepare(
    `INSERT INTO boxes (user_id, name, host_key) VALUES (?, ?, ?)
     ON CONFLICT (user_id, name) DO UPDATE SET host_key = excluded.host_key`,
  ).run(userId, name, hostKey);
  return !row?.host_key;
}

/** Keeps the chats of a box that was replaced, under a name no box can have, so that the new one does not get them. */
export function setAside(userId: string, name: string) {
  pauseSchedulesOf(userId, name);
  moveSessions(userId, name, `${name} (replaced)`);
  db.prepare("DELETE FROM boxes WHERE user_id = ? AND name = ?").run(userId, name);
  changed(userId, "boxes");
}

/** Gives all sessions and schedules of a box to another. */
export function moveSessions(userId: string, name: string, to: string) {
  db.prepare(
    `UPDATE schedules SET start = json_set(start, '$.box', :to) WHERE user_id = :userId AND start ->> 'box' = :name`,
  ).run({ userId, name, to });
  // An agent there may not have the conversation, or only an older state of it.
  for (const { id, box } of listSessions(userId)) if (box === name) forgetConversation(id, { box: to });
  changed(userId, "schedules");
}

export function pauseSchedulesOf(userId: string, name: string) {
  db.prepare(`UPDATE schedules SET paused = 1 WHERE ${schedulesOfBox}`).run({ userId, name });
  changed(userId, "schedules");
}

/** Deletes everything Cortex keeps of a box. */
export function forgetBox(userId: string, name: string) {
  const box = { userId, name };
  db.prepare(`DELETE FROM schedules WHERE ${schedulesOfBox}`).run(box);
  db.prepare(`DELETE FROM sessions WHERE ${ofBox}`).run(box);
  db.prepare("DELETE FROM boxes WHERE user_id = :userId AND name = :name").run(box);
  changed(userId, "sessions");
  changed(userId, "schedules");
  changed(userId, "boxes");
}
