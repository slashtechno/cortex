// Projects: groups of chats that share a folder. The folder layout is in workspace/paths.ts.
import { randomUUID } from "node:crypto";
import type { Project } from "@cortex/shared";
import { db } from "../db/client.ts";

interface Row {
  id: string;
  name: string;
  slug: string;
  archived: number;
  created_at: string;
  chat_count: number;
}

const SELECT = `SELECT p.*, (SELECT COUNT(*) FROM sessions s WHERE s.project_id = p.id AND s.archived = 0) AS chat_count FROM projects p`;

const toProject = (r: Row): Project => ({ id: r.id, name: r.name, slug: r.slug, archived: r.archived === 1, chatCount: r.chat_count, createdAt: r.created_at });

export function slugify(name: string): string {
  const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return base || "project";
}

export function listProjects(): Project[] {
  return db.query<Row, []>(`${SELECT} ORDER BY p.created_at DESC, p.rowid DESC`).all().map(toProject);
}

export function getProject(id: string): Project | null {
  const row = db.query<Row, [string]>(`${SELECT} WHERE p.id = ?`).get(id);
  return row ? toProject(row) : null;
}

export function createProject(name: string, fixedSlug?: string): Project {
  const trimmed = name.trim().slice(0, 80);
  if (!trimmed) throw new Error("name required");
  const base = fixedSlug ?? slugify(trimmed);
  let slug = base;
  for (let n = 2; db.query("SELECT 1 FROM projects WHERE slug = ?").get(slug); n++) slug = `${base}-${n}`;
  const id = randomUUID();
  db.query("INSERT INTO projects (id, name, slug, archived, created_at) VALUES (?, ?, ?, 0, ?)").run(id, trimmed, slug, new Date().toISOString());
  return getProject(id)!;
}

export function updateProject(id: string, changes: { name?: string; archived?: boolean }): Project {
  const current = getProject(id);
  if (!current) throw new Error(`Unknown project ${id}`);
  const name = changes.name !== undefined ? changes.name.trim().slice(0, 80) : current.name;
  if (!name) throw new Error("name required");
  db.query("UPDATE projects SET name = ?, archived = ? WHERE id = ?").run(name, (changes.archived ?? current.archived) ? 1 : 0, id);
  return getProject(id)!;
}

export function setSessionProject(sessionId: string, projectId: string | null): void {
  db.query("UPDATE sessions SET project_id = ? WHERE id = ?").run(projectId, sessionId);
}
