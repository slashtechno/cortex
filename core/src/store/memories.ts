// Memory rows: instructions and facts per project, searched with FTS5.
import type { Database } from "bun:sqlite";
import type { MemoryKind, Resource } from "@cortex/shared";
import { newId } from "./db.ts";
import { matchQuery } from "./search.ts";

export type Memory = {
  id: string;
  projectId: string;
  kind: MemoryKind;
  text: string;
  origin: "user" | "agent";
  sourceTaskId: string | null;
  sourceTaskTitle: string | null;
  sourceSeq: number | null;
  /** Null for a memory the agent suggested that the user has not kept: no task loads or finds it. */
  keptAt: number | null;
  createdAt: number;
};

type Row = {
  id: string;
  project_id: string;
  kind: MemoryKind;
  text: string;
  origin: "user" | "agent";
  source_task_id: string | null;
  title: string | null;
  source_seq: number | null;
  kept_at: number | null;
  created_at: number;
};
const toMemory = (r: Row): Memory => ({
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
const SELECT = "SELECT n.id, n.project_id, n.kind, n.text, n.origin, n.source_task_id, t.title, n.source_seq, n.kept_at, n.created_at FROM memories n LEFT JOIN tasks t ON t.id = n.source_task_id";

export function createMemoryRows(db: Database, now: () => number, changed: (resource: Resource, id: string) => void) {
  const memory = (id: string): Memory | null => {
    const r = db.query<Row, [string]>(`${SELECT} WHERE n.id = ?`).get(id);
    return r ? toMemory(r) : null;
  };
  return {
    memory,

    /** Kept memories of these projects: instructions first, then facts newest first. */
    projectMemories(projectIds: string[]): Memory[] {
      const marks = projectIds.map(() => "?").join(",");
      return db
        .query<Row, string[]>(`${SELECT} WHERE n.project_id IN (${marks}) AND n.kept_at IS NOT NULL ORDER BY n.kind = 'fact', CASE n.kind WHEN 'fact' THEN -n.n ELSE n.n END`)
        .all(...projectIds)
        .map(toMemory);
    },

    createMemory(o: { projectId: string; kind: MemoryKind; text: string; origin: "user" | "agent"; kept: boolean; sourceTaskId?: string | null; sourceSeq?: number | null }): Memory {
      const id = newId("n");
      const at = now();
      db.run("INSERT INTO memories (id, project_id, kind, text, origin, source_task_id, source_seq, kept_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", [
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
      changed("memory", id);
      return memory(id)!;
    },

    /** Keeps a suggested memory, so tasks load it from their next turn. */
    keepMemory(id: string): boolean {
      const ok = db.run("UPDATE memories SET kept_at = ? WHERE id = ? AND kept_at IS NULL", [now(), id]).changes > 0;
      if (ok) changed("memory", id);
      return ok;
    },

    /** A memory with this text in these projects, kept or suggested, so the same suggestion is not saved twice. */
    memoryWithText(text: string, projectId: string): Memory | null {
      const r = db.query<Row, [string, string]>(`${SELECT} WHERE n.text = ? AND n.project_id = ?`).get(text, projectId);
      return r ? toMemory(r) : null;
    },

    /** Suggestions in every project, oldest first. */
    suggestedMemories(): Memory[] {
      return db.query<Row, []>(`${SELECT} WHERE n.kept_at IS NULL ORDER BY n.n`).all().map(toMemory);
    },

    updateMemory(id: string, n: { projectId: string; kind: MemoryKind; text: string }) {
      db.run("UPDATE memories SET project_id = ?, kind = ?, text = ? WHERE id = ?", [n.projectId, n.kind, n.text, id]);
      changed("memory", id);
    },

    deleteMemory(id: string): boolean {
      const ok = db.run("DELETE FROM memories WHERE id = ?", [id]).changes > 0;
      if (ok) changed("memory", id);
      return ok;
    },

    /** Memories that calls in these tasks saved, for the delete dialog. */
    memoriesFrom(taskIds: string[]): Memory[] {
      const marks = taskIds.map(() => "?").join(",");
      return db
        .query<Row, string[]>(`${SELECT} WHERE n.source_task_id IN (${marks})`)
        .all(...taskIds)
        .map(toMemory);
    },

    searchMemories(query: string, first: string[], limit = 10): Memory[] {
      const match = matchQuery(query);
      if (!match) return [];
      const marks = first.map(() => "?").join(",");
      return db
        .query<Row, (string | number)[]>(
          `${SELECT} JOIN memories_fts ON memories_fts.rowid = n.n WHERE memories_fts MATCH ? AND n.kept_at IS NOT NULL ORDER BY n.project_id IN (${marks}) DESC, bm25(memories_fts) LIMIT ?`,
        )
        .all(match, ...first, limit)
        .map(toMemory);
    },
  };
}
