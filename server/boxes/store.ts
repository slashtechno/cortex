// What the user chose for a box: what Cortex lets in and out of it. How a session works is the session's own.
import { changed } from "../changes.ts";
import { db } from "../db.ts";
import type { Defaults } from "../sessions/defaults.ts";

export type Choices = {
  /** Whether git there can use the user's keys. */
  git: boolean;
  /** Contact with sessions in other boxes. To ask is about sending a message: reading is then allowed. */
  others: "off" | "ask" | "allow";
  /** Connections its agents cannot use, by id. */
  without: string[];
  /** What new sessions there start with, where that differs from Settings. */
  start: Defaults;
};

/** A box nothing was chosen for has no row. */
const usual: Choices = { git: true, others: "off", without: [], start: {} };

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

/** For a box that is gone, so that a new one of the same name starts as usual. */
export const forgetChoices = (userId: string, box: string) =>
  db.prepare("DELETE FROM boxes WHERE user_id = ? AND name = ?").run(userId, box);

/** What sessions in two boxes may do with each other. The stricter decides. Within a box they share everything anyway. */
export function contact(userId: string, from: string, to: string): Choices["others"] {
  if (from === to) return "allow";
  const both = [from, to].map((box) => choicesOf(userId, box).others);
  return both.includes("off") ? "off" : both.includes("ask") ? "ask" : "allow";
}
