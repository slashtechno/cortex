// Secret rows (values arrive sealed) and the record of each time a command received one.
import type { Database } from "bun:sqlite";
import type { SecretSummary, SecretUse } from "@cortex/shared";
import { newId } from "./db.ts";

export type SecretRow = { id: string; name: string; value: string; shell: boolean };

type Row = { id: string; name: string; value: string; shell: number; created_at: number; updated_at: number; last_used: number | null; uses: number };

export function createSecretRows(db: Database, now: () => number, changed: (resource: "secret", id: string) => void) {
  return {
    secretList(): SecretSummary[] {
      return db
        .query<Row, []>(
          `SELECT s.*, (SELECT max(at) FROM secret_uses u WHERE u.secret_id = s.id) AS last_used, (SELECT count(*) FROM secret_uses u WHERE u.secret_id = s.id) AS uses
           FROM secrets s ORDER BY s.name`,
        )
        .all()
        .map((r) => ({ id: r.id, name: r.name, shell: !!r.shell, createdAt: r.created_at, updatedAt: r.updated_at, lastUsedAt: r.last_used, uses: r.uses }));
    },

    secretByName(name: string): SecretRow | null {
      const r = db.query<Row, [string]>("SELECT * FROM secrets WHERE name = ?").get(name);
      return r ? { id: r.id, name: r.name, value: r.value, shell: !!r.shell } : null;
    },

    /** Creates the secret, or replaces the value of the one with this name; the shell switch is kept. */
    putSecret(name: string, sealed: string): string {
      const id = db
        .query<{ id: string }, [string, string, string, number, number]>(
          "INSERT INTO secrets (id, home_id, name, value, created_at, updated_at) VALUES (?, 'home', ?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at RETURNING id",
        )
        .get(newId("s"), name, sealed, now(), now())!.id;
      changed("secret", id);
      return id;
    },

    setSecretShell(id: string, shell: boolean): boolean {
      const ok = db.run("UPDATE secrets SET shell = ?, updated_at = ? WHERE id = ?", [shell ? 1 : 0, now(), id]).changes === 1;
      if (ok) changed("secret", id);
      return ok;
    },

    deleteSecret(id: string): boolean {
      const ok = db.run("DELETE FROM secrets WHERE id = ?", [id]).changes === 1;
      if (ok) changed("secret", id);
      return ok;
    },

    recordSecretUse(o: { secretId: string; taskId: string; tool: string; callId: string }) {
      db.run("INSERT INTO secret_uses (secret_id, task_id, tool, call_id, at) VALUES (?, ?, ?, ?, ?)", [o.secretId, o.taskId, o.tool, o.callId, now()]);
      changed("secret", o.secretId);
    },

    secretUses(id: string, limit = 50): SecretUse[] {
      return db
        .query<{ task_id: string | null; title: string | null; tool: string; call_id: string; at: number }, [string, number]>(
          "SELECT u.task_id, t.title, u.tool, u.call_id, u.at FROM secret_uses u LEFT JOIN tasks t ON t.id = u.task_id WHERE u.secret_id = ? ORDER BY u.at DESC, u.id DESC LIMIT ?",
        )
        .all(id, limit)
        .map((r) => ({ taskId: r.task_id, taskTitle: r.title, tool: r.tool, callId: r.call_id, at: r.at }));
    },
  };
}
