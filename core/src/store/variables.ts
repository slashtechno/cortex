// Environment variables for commands; values arrive sealed.
import type { Database } from "bun:sqlite";
import { newId } from "./db.ts";
import { offerEverywhere } from "./offers.ts";

export type VariableRow = { id: string; name: string; value: string; updatedAt: number };

const SELECT = "SELECT v.id, v.name, v.value, v.updated_at AS updatedAt FROM variables v";

export function createVariableRows(db: Database, now: () => number, changed: (resource: "variable", id: string) => void) {
  return {
    variables: (): VariableRow[] => db.query<VariableRow, []>(`${SELECT} ORDER BY v.name`).all(),

    projectVariables: (projectId: string): VariableRow[] =>
      db.query<VariableRow, [string]>(`${SELECT} JOIN project_variables pv ON pv.variable_id = v.id WHERE pv.project_id = ? ORDER BY v.name`).all(projectId),

    /** Creates the variable in every project, or replaces the value of the one with this name. */
    putVariable(name: string, sealed: string): string {
      const old = db.query<{ id: string }, [string]>("SELECT id FROM variables WHERE name = ?").get(name);
      const id = old?.id ?? newId("s");
      if (old) db.run("UPDATE variables SET value = ?, updated_at = ? WHERE id = ?", [sealed, now(), id]);
      else {
        db.run("INSERT INTO variables (id, home_id, name, value, created_at, updated_at) VALUES (?, 'home', ?, ?, ?, ?)", [id, name, sealed, now(), now()]);
        offerEverywhere(db, "variable", id);
      }
      changed("variable", id);
      return id;
    },

    deleteVariable(id: string): boolean {
      const ok = db.run("DELETE FROM variables WHERE id = ?", [id]).changes > 0;
      if (ok) changed("variable", id);
      return ok;
    },
  };
}
