// Note rows (memory): instructions and facts per project, archived rather than deleted, and searched with FTS5.
import type { Database } from "bun:sqlite";
import type { NoteKind, Resource } from "@cortex/shared";
import { newId } from "./db.ts";

export type Note = {
  id: string;
  projectId: string;
  kind: NoteKind;
  text: string;
  origin: "user" | "agent";
  sourceTaskId: string | null;
  sourceTaskTitle: string | null;
  sourceSeq: number | null;
  archivedAt: number | null;
  createdAt: number;
};

type Row = {
  id: string;
  project_id: string;
  kind: NoteKind;
  text: string;
  origin: "user" | "agent";
  source_task_id: string | null;
  title: string | null;
  source_seq: number | null;
  archived_at: number | null;
  created_at: number;
};
const toNote = (r: Row): Note => ({
  id: r.id,
  projectId: r.project_id,
  kind: r.kind,
  text: r.text,
  origin: r.origin,
  sourceTaskId: r.source_task_id,
  sourceTaskTitle: r.title,
  sourceSeq: r.source_seq,
  archivedAt: r.archived_at,
  createdAt: r.created_at,
});
const SELECT = "SELECT n.id, n.project_id, n.kind, n.text, n.origin, n.source_task_id, t.title, n.source_seq, n.archived_at, n.created_at FROM notes n LEFT JOIN tasks t ON t.id = n.source_task_id";

/** FTS5 reads *, ", -, AND, OR and NOT as operators, so a query becomes an OR of quoted words. */
export function matchQuery(raw: string): string | null {
  const words = raw
    .split(/\s+/)
    .map((w) => w.replace(/"/g, "").trim())
    .filter(Boolean)
    .slice(0, 12);
  return words.length ? words.map((w) => `"${w}"`).join(" OR ") : null;
}

export function createNoteRows(db: Database, now: () => number, changed: (resource: Resource, id: string) => void) {
  const note = (id: string): Note | null => {
    const r = db.query<Row, [string]>(`${SELECT} WHERE n.id = ?`).get(id);
    return r ? toNote(r) : null;
  };
  return {
    note,

    /** Active notes of these projects: instructions first, then facts newest first. */
    activeNotes(projectIds: string[]): Note[] {
      const marks = projectIds.map(() => "?").join(",");
      return db
        .query<Row, string[]>(`${SELECT} WHERE n.project_id IN (${marks}) AND n.archived_at IS NULL ORDER BY n.kind = 'fact', CASE n.kind WHEN 'fact' THEN -n.n ELSE n.n END`)
        .all(...projectIds)
        .map(toNote);
    },

    archivedNotes(projectId: string): Note[] {
      return db.query<Row, [string]>(`${SELECT} WHERE n.project_id = ? AND n.archived_at IS NOT NULL ORDER BY n.archived_at DESC`).all(projectId).map(toNote);
    },

    createNote(o: { projectId: string; kind: NoteKind; text: string; origin: "user" | "agent"; sourceTaskId?: string | null; sourceSeq?: number | null }): Note {
      const id = newId("n");
      db.run("INSERT INTO notes (id, project_id, kind, text, origin, source_task_id, source_seq, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [
        id,
        o.projectId,
        o.kind,
        o.text,
        o.origin,
        o.sourceTaskId ?? null,
        o.sourceSeq ?? null,
        now(),
      ]);
      changed("note", id);
      return note(id)!;
    },

    setNoteArchived(id: string, archived: boolean): boolean {
      const ok = db.run(`UPDATE notes SET archived_at = ? WHERE id = ? AND archived_at IS ${archived ? "" : "NOT "}NULL`, [archived ? now() : null, id]).changes === 1;
      if (ok) changed("note", id);
      return ok;
    },

    deleteNote(id: string): boolean {
      const ok = db.run("DELETE FROM notes WHERE id = ?", [id]).changes === 1;
      if (ok) changed("note", id);
      return ok;
    },

    /** Active notes that calls in these tasks saved, for the delete dialog. */
    notesFrom(taskIds: string[]): Note[] {
      const marks = taskIds.map(() => "?").join(",");
      return db
        .query<Row, string[]>(`${SELECT} WHERE n.source_task_id IN (${marks}) AND n.archived_at IS NULL`)
        .all(...taskIds)
        .map(toNote);
    },

    searchNotes(query: string, projectIds: string[], limit = 10): Note[] {
      const match = matchQuery(query);
      if (!match) return [];
      const marks = projectIds.map(() => "?").join(",");
      return db
        .query<Row, (string | number)[]>(
          `${SELECT} JOIN notes_fts ON notes_fts.rowid = n.n WHERE notes_fts MATCH ? AND n.project_id IN (${marks}) AND n.archived_at IS NULL ORDER BY bm25(notes_fts) LIMIT ?`,
        )
        .all(match, ...projectIds, limit)
        .map(toNote);
    },
  };
}
