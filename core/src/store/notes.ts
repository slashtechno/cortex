// Note rows: instructions and facts per project, searched with FTS5.
import type { Database } from "bun:sqlite";
import type { NoteKind, Resource } from "@cortex/shared";
import { newId } from "./db.ts";
import { matchQuery } from "./search.ts";

export type Note = {
  id: string;
  projectId: string;
  kind: NoteKind;
  text: string;
  origin: "user" | "agent";
  sourceTaskId: string | null;
  sourceTaskTitle: string | null;
  sourceSeq: number | null;
  /** Null for a note the agent suggested that the user has not kept: no task loads or finds it. */
  keptAt: number | null;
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
  kept_at: number | null;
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
  keptAt: r.kept_at,
  createdAt: r.created_at,
});
const SELECT = "SELECT n.id, n.project_id, n.kind, n.text, n.origin, n.source_task_id, t.title, n.source_seq, n.kept_at, n.created_at FROM notes n LEFT JOIN tasks t ON t.id = n.source_task_id";

export function createNoteRows(db: Database, now: () => number, changed: (resource: Resource, id: string) => void) {
  const note = (id: string): Note | null => {
    const r = db.query<Row, [string]>(`${SELECT} WHERE n.id = ?`).get(id);
    return r ? toNote(r) : null;
  };
  return {
    note,

    /** Kept notes of these projects: instructions first, then facts newest first. */
    projectNotes(projectIds: string[]): Note[] {
      const marks = projectIds.map(() => "?").join(",");
      return db
        .query<Row, string[]>(`${SELECT} WHERE n.project_id IN (${marks}) AND n.kept_at IS NOT NULL ORDER BY n.kind = 'fact', CASE n.kind WHEN 'fact' THEN -n.n ELSE n.n END`)
        .all(...projectIds)
        .map(toNote);
    },

    createNote(o: { projectId: string; kind: NoteKind; text: string; origin: "user" | "agent"; kept: boolean; sourceTaskId?: string | null; sourceSeq?: number | null }): Note {
      const id = newId("n");
      const at = now();
      db.run("INSERT INTO notes (id, project_id, kind, text, origin, source_task_id, source_seq, kept_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", [
        id,
        o.projectId,
        o.kind,
        o.text,
        o.origin,
        o.sourceTaskId ?? null,
        o.sourceSeq ?? null,
        o.kept ? at : null,
        at,
      ]);
      changed("note", id);
      return note(id)!;
    },

    /** Keeps a suggested note, so tasks load it from their next turn. */
    keepNote(id: string): boolean {
      const ok = db.run("UPDATE notes SET kept_at = ? WHERE id = ? AND kept_at IS NULL", [now(), id]).changes > 0;
      if (ok) changed("note", id);
      return ok;
    },

    /** A note with this text in these projects, kept or suggested, so the same suggestion is not saved twice. */
    noteWithText(text: string, projectId: string): Note | null {
      const r = db.query<Row, [string, string]>(`${SELECT} WHERE n.text = ? AND n.project_id = ?`).get(text, projectId);
      return r ? toNote(r) : null;
    },

    /** Suggestions in every project, oldest first. */
    suggestedNotes(): Note[] {
      return db.query<Row, []>(`${SELECT} WHERE n.kept_at IS NULL ORDER BY n.n`).all().map(toNote);
    },

    updateNote(id: string, n: { projectId: string; kind: NoteKind; text: string }) {
      db.run("UPDATE notes SET project_id = ?, kind = ?, text = ? WHERE id = ?", [n.projectId, n.kind, n.text, id]);
      changed("note", id);
    },

    deleteNote(id: string): boolean {
      const ok = db.run("DELETE FROM notes WHERE id = ?", [id]).changes > 0;
      if (ok) changed("note", id);
      return ok;
    },

    /** Notes that calls in these tasks saved, for the delete dialog. */
    notesFrom(taskIds: string[]): Note[] {
      const marks = taskIds.map(() => "?").join(",");
      return db
        .query<Row, string[]>(`${SELECT} WHERE n.source_task_id IN (${marks})`)
        .all(...taskIds)
        .map(toNote);
    },

    searchNotes(query: string, first: string[], limit = 10): Note[] {
      const match = matchQuery(query);
      if (!match) return [];
      const marks = first.map(() => "?").join(",");
      return db
        .query<Row, (string | number)[]>(
          `${SELECT} JOIN notes_fts ON notes_fts.rowid = n.n WHERE notes_fts MATCH ? AND n.kept_at IS NOT NULL ORDER BY n.project_id IN (${marks}) DESC, bm25(notes_fts) LIMIT ?`,
        )
        .all(match, ...first, limit)
        .map(toNote);
    },
  };
}
