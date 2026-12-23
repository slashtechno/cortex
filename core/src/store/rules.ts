// Rule rows: the user's allow, ask or deny for a tool name or a command pattern.
import type { Database } from "bun:sqlite";
import type { Rule, RuleVerdict } from "@cortex/shared";
import { newId } from "./db.ts";

type Row = { id: string; tool: string; pattern: string | null; verdict: RuleVerdict; created_at: number };
const toRule = (r: Row): Rule => ({ id: r.id, tool: r.tool, pattern: r.pattern, verdict: r.verdict, createdAt: r.created_at });

export function createRuleRows(db: Database, now: () => number, changed: (resource: "rule", id: string) => void) {
  return {
    rules(): Rule[] {
      return db.query<Row, []>("SELECT * FROM rules ORDER BY created_at, id").all().map(toRule);
    },

    createRule(o: { tool: string; pattern: string | null; verdict: RuleVerdict }): Rule {
      const id = newId("u");
      db.run("INSERT INTO rules (id, home_id, tool, pattern, verdict, created_at) VALUES (?, 'home', ?, ?, ?, ?)", [id, o.tool, o.pattern, o.verdict, now()]);
      changed("rule", id);
      return toRule(db.query<Row, [string]>("SELECT * FROM rules WHERE id = ?").get(id)!);
    },

    setRuleTool(id: string, tool: string) {
      db.run("UPDATE rules SET tool = ? WHERE id = ?", [tool, id]);
      changed("rule", id);
    },

    deleteRule(id: string): boolean {
      const ok = db.run("DELETE FROM rules WHERE id = ?", [id]).changes > 0;
      if (ok) changed("rule", id);
      return ok;
    },
  };
}
