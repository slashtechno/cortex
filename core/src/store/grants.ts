// Grant rows: what the user lets a connection reach, always or in one task.
import type { Database } from "bun:sqlite";
import { newId } from "./db.ts";

export type GrantRow = { id: string; connectionId: string; taskId: string | null; taskTitle: string | null; scope: string; createdAt: number; usedAt: number | null };

const COLUMNS =
  "g.id, g.connection_id AS connectionId, g.task_id AS taskId, t.title AS taskTitle, g.scope, g.created_at AS createdAt, g.used_at AS usedAt FROM grants g LEFT JOIN tasks t ON t.id = g.task_id";

export function createGrantRows(db: Database, now: () => number, changed: (resource: "connection", id: string) => void) {
  return {
    grants(connectionId: string): GrantRow[] {
      return db.query<GrantRow, [string]>(`SELECT ${COLUMNS} WHERE g.connection_id = ? ORDER BY g.scope, g.task_id IS NOT NULL, g.created_at`).all(connectionId);
    },

    grant(id: string): GrantRow | null {
      return db.query<GrantRow, [string]>(`SELECT ${COLUMNS} WHERE g.id = ?`).get(id);
    },

    /** Giving one that exists changes nothing. */
    createGrant(o: { connectionId: string; taskId: string | null; scope: string }) {
      db.run("INSERT OR IGNORE INTO grants (id, connection_id, task_id, scope, created_at) VALUES (?, ?, ?, ?, ?)", [newId("g"), o.connectionId, o.taskId, o.scope, now()]);
      changed("connection", o.connectionId);
    },

    /** Not announced: a use happens many times a minute, and lists read it when they next load. */
    useGrant(id: string) {
      db.run("UPDATE grants SET used_at = ? WHERE id = ?", [now(), id]);
    },

    deleteGrant(id: string): boolean {
      const row = db.query<{ connection_id: string }, [string]>("DELETE FROM grants WHERE id = ? RETURNING connection_id").get(id);
      if (row) changed("connection", row.connection_id);
      return !!row;
    },
  };
}
