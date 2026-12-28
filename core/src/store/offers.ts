// Which projects a connection or a variable is available in: one link table each, read and written the same way.
import type { Database } from "bun:sqlite";
import { UNCATEGORIZED } from "./db.ts";

const LINKS = { connection: "project_connections", variable: "project_variables" } as const;
type Offered = keyof typeof LINKS;

export function createOfferRows(db: Database, changed: (resource: Offered, id: string) => void) {
  return {
    projectsOf: (kind: Offered, id: string): string[] =>
      db
        .query<{ project_id: string }, [string]>(`SELECT project_id FROM ${LINKS[kind]} WHERE ${kind}_id = ?`)
        .all(id)
        .map((r) => r.project_id),

    setProjectsOf(kind: Offered, id: string, projectIds: string[]) {
      db.run(`DELETE FROM ${LINKS[kind]} WHERE ${kind}_id = ?`, [id]);
      for (const p of projectIds) db.run(`INSERT OR IGNORE INTO ${LINKS[kind]} (project_id, ${kind}_id) SELECT id, ? FROM projects WHERE id = ?`, [id, p]);
      changed(kind, id);
    },
  };
}

/** A new connection or variable is available in every project that exists now. */
export const offerEverywhere = (db: Database, kind: Offered, id: string) => void db.run(`INSERT INTO ${LINKS[kind]} (project_id, ${kind}_id) SELECT id, ? FROM projects`, [id]);

/** A new project gets what Uncategorized has. */
export function offerLikeUncategorized(db: Database, projectId: string) {
  for (const [kind, table] of Object.entries(LINKS)) db.run(`INSERT INTO ${table} (project_id, ${kind}_id) SELECT ?, ${kind}_id FROM ${table} WHERE project_id = ?`, [projectId, UNCATEGORIZED]);
}
