// Skill suggestion rows: what the agent wrote with skill_write, until the user keeps or deletes it.
import type { Database } from "bun:sqlite";
import type { Resource } from "@cortex/shared";

export type SkillSuggestionRow = { name: string; text: string; files: Record<string, string>; sourceTaskId: string | null; createdAt: number };

type Row = { name: string; text: string; files: string; source_task_id: string | null; created_at: number };
const toRow = (r: Row): SkillSuggestionRow => ({ name: r.name, text: r.text, files: JSON.parse(r.files), sourceTaskId: r.source_task_id, createdAt: r.created_at });

export function createSkillRows(db: Database, now: () => number, changed: (r: Resource, id: string) => void) {
  return {
    /** Saves a suggestion, replacing an earlier one of the same name. */
    suggestSkill(o: { name: string; text: string; files: Record<string, string>; sourceTaskId: string | null }) {
      db.run(
        "INSERT INTO skill_suggestions (name, home_id, text, files, source_task_id, created_at) VALUES (?, 'home', ?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET text = excluded.text, files = excluded.files, source_task_id = excluded.source_task_id, created_at = excluded.created_at",
        [o.name, o.text, JSON.stringify(o.files), o.sourceTaskId, now()],
      );
      changed("skill", o.name);
    },

    skillSuggestion(name: string): SkillSuggestionRow | null {
      const r = db.query<Row, [string]>("SELECT * FROM skill_suggestions WHERE name = ?").get(name);
      return r ? toRow(r) : null;
    },

    /** Oldest first. */
    skillSuggestions(): SkillSuggestionRow[] {
      return db.query<Row, []>("SELECT * FROM skill_suggestions ORDER BY created_at, name").all().map(toRow);
    },

    deleteSkillSuggestion(name: string): boolean {
      const ok = db.run("DELETE FROM skill_suggestions WHERE name = ?", [name]).changes > 0;
      if (ok) changed("skill", name);
      return ok;
    },
  };
}
