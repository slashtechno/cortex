// Every value sealed with the secrets key, in one list: changed together to a new key, or forgotten together when the key is lost.
import { Database } from "bun:sqlite";

/** The sealed columns; a new one belongs here, or a key change leaves it unreadable. */
const SEALED = [
  ["providers", "api_key"],
  ["connections", "credentials"],
  ["variables", "value"],
  ["home", "totp_secret"],
  ["home", "vapid"],
  ["home", "search_key"],
] as const;

/** What proves a key: its salt, rounds and a value sealed with it. */
export type VaultHeader = { vaultSalt: string; vaultIterations: number | null; vaultCheck: string | null };

export function createSealedRows(db: Database) {
  return {
    /** Rewrites every sealed value and the header in one transaction, so a crash leaves the old key or the new one. */
    reseal(next: (sealed: string) => string, header: VaultHeader) {
      db.transaction(() => {
        for (const [table, col] of SEALED) {
          for (const r of db.query<{ id: string; v: string }, []>(`SELECT id, ${col} AS v FROM ${table} WHERE ${col} IS NOT NULL`).all()) {
            db.run(`UPDATE ${table} SET ${col} = ? WHERE id = ?`, [next(r.v), r.id]);
          }
        }
        db.run("UPDATE home SET vault_salt = ?, vault_iterations = ?, vault_check = ?", [header.vaultSalt, header.vaultIterations, header.vaultCheck]);
      })();
    },

    /** Drops every sealed value and the header, for a lost key; what used them asks for them again. Counts what was dropped. */
    forgetSealed(): { providers: number; connections: number; variables: number; twoFactor: boolean; funnel: boolean } {
      return db.transaction(() => {
        const count = (sql: string) => db.query<{ n: number }, []>(sql).get()!.n;
        const out = {
          providers: count("SELECT count(*) AS n FROM providers WHERE api_key IS NOT NULL"),
          connections: count("SELECT count(*) AS n FROM connections WHERE credentials IS NOT NULL"),
          variables: count("SELECT count(*) AS n FROM variables"),
          twoFactor: count("SELECT totp_on AS n FROM home") === 1,
          funnel: count("SELECT count(*) AS n FROM home WHERE tailscale_mode = 'funnel'") === 1,
        };
        db.run("UPDATE providers SET api_key = NULL");
        db.run("UPDATE connections SET credentials = NULL, status = 'needs_auth', error = NULL WHERE credentials IS NOT NULL");
        db.run("DELETE FROM variables");
        // Two-factor goes off with its secret, and Funnel, which needs it, drops to Serve; push subscriptions were made for the old push key.
        db.run("UPDATE home SET tailscale_mode = CASE tailscale_mode WHEN 'funnel' THEN 'serve' ELSE tailscale_mode END");
        db.run(
          "UPDATE home SET totp_secret = NULL, totp_on = 0, recovery_codes = '[]', vapid = NULL, vapid_public = NULL, search_key = NULL, vault_salt = NULL, vault_iterations = NULL, vault_check = NULL",
        );
        db.run("UPDATE devices SET push = NULL, push_tags = '[]'");
        return out;
      })();
    },
  };
}

/** A database file's header, read without migrating or locking it; null when it has none. */
export function readVaultHeader(path: string): VaultHeader | null {
  const db = new Database(path, { readonly: true });
  try {
    const h = db.query<VaultHeader, []>("SELECT vault_salt AS vaultSalt, vault_iterations AS vaultIterations, vault_check AS vaultCheck FROM home").get();
    return h?.vaultSalt ? h : null;
  } finally {
    db.close();
  }
}
