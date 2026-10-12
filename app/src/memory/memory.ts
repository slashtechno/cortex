// Short facts the agent saves for later chats: about the user in general, or about one project.
import type { MemoryEntry } from "@cortex/shared";
import { db } from "../db/client.ts";

// Long enough for a sentence; detail belongs in a file.
export const MAX_ENTRY_CHARS = 300;

interface Row {
  id: number;
  text: string;
  slug: string | null;
  name: string | null;
  created_at: string;
}

const SELECT = "SELECT m.id, m.text, p.slug, p.name, m.created_at FROM memory m LEFT JOIN projects p ON p.id = m.project_id";

const toEntry = (r: Row): MemoryEntry => ({ id: r.id, text: r.text, projectSlug: r.slug, projectName: r.name, createdAt: r.created_at });

export const listMemory = (): MemoryEntry[] => db.query<Row, []>(`${SELECT} ORDER BY m.id DESC`).all().map(toEntry);

export const getMemory = (id: number): MemoryEntry | null => {
  const row = db.query<Row, [number]>(`${SELECT} WHERE m.id = ?`).get(id);
  return row ? toEntry(row) : null;
};

// What a chat is told: everything about the user, then everything about the chat's own project.
export function memoryFor(sessionId: string): MemoryEntry[] {
  const rows = db
    .query<Row, [string]>(`${SELECT} WHERE m.project_id IS NULL OR m.project_id = (SELECT project_id FROM sessions WHERE id = ?) ORDER BY m.project_id IS NOT NULL, m.id`)
    .all(sessionId);
  return rows.map(toEntry);
}

export function addMemory(text: string, projectSlug?: string): MemoryEntry {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("text required");
  if (trimmed.length > MAX_ENTRY_CHARS) {
    throw new Error(`A note is at most ${MAX_ENTRY_CHARS} characters (this one is ${trimmed.length}). Shorten it, and keep the detail in a file.`);
  }
  let projectId: string | null = null;
  if (projectSlug) {
    projectId = db.query<{ id: string }, [string]>("SELECT id FROM projects WHERE slug = ?").get(projectSlug)?.id ?? null;
    if (!projectId) {
      const slugs = db.query<{ slug: string }, []>("SELECT slug FROM projects ORDER BY created_at").all().map((p) => p.slug);
      throw new Error(`No project "${projectSlug}". ${slugs.length ? `Projects: ${slugs.join(", ")}.` : "There are no projects."}`);
    }
  }
  const { lastInsertRowid } = db.query("INSERT INTO memory (project_id, text, created_at) VALUES (?, ?, ?)").run(projectId, trimmed, new Date().toISOString());
  return getMemory(Number(lastInsertRowid))!;
}

export const removeMemory = (id: number): boolean => db.query("DELETE FROM memory WHERE id = ?").run(id).changes > 0;
