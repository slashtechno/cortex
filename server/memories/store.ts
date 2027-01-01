import { randomUUID } from "node:crypto";
import { changed } from "../changes.ts";
import { db } from "../db.ts";

export type Memory = {
  id: string;
  user_id: string;
  title: string;
  text: string;
  /** 1 for a memory: every session gets the whole text. 0 for a skill: agents see the title, and read it when needed. */
  always: number;
};
export type NewMemory = Pick<Memory, "title" | "text"> & { always: boolean };

export const listMemories = (userId: string) =>
  db
    .prepare("SELECT * FROM memories WHERE user_id = ? ORDER BY title COLLATE NOCASE")
    .all(userId) as Memory[];

export function getMemory(userId: string, id: string): Memory {
  const memory = db.prepare("SELECT * FROM memories WHERE id = ? AND user_id = ?").get(id, userId);
  if (!memory) throw new Error(`There is no memory ${id}`);
  return memory as Memory;
}

export function saveMemory(userId: string, { title, text, always }: NewMemory, id?: string) {
  if (id) getMemory(userId, id);
  const saved = id ?? randomUUID().slice(0, 8);
  db.prepare(
    `INSERT INTO memories (id, user_id, title, text, always) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET title = excluded.title, text = excluded.text, always = excluded.always`,
  ).run(saved, userId, title, text, Number(always));
  changed(userId, "memories");
  return saved;
}

export function deleteMemory(userId: string, id: string) {
  db.prepare("DELETE FROM memories WHERE id = ? AND user_id = ?").run(id, userId);
  changed(userId, "memories");
}
