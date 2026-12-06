// Provider rows: a model server, the adapter that speaks to it, its sealed key and adapter options.
import type { Database } from "bun:sqlite";
import type { ProviderKind, ProviderOptions } from "@cortex/shared";
import { newId } from "./db.ts";

export type Provider = { id: string; kind: ProviderKind; name: string; url: string; apiKey: string | null; options: ProviderOptions; createdAt: number };

type Row = { id: string; kind: ProviderKind; name: string; url: string; api_key: string | null; options: string; created_at: number };
const toProvider = (r: Row): Provider => ({ id: r.id, kind: r.kind, name: r.name, url: r.url, apiKey: r.api_key, options: JSON.parse(r.options), createdAt: r.created_at });

export function createProviderRows(db: Database, now: () => number, changed: (resource: "provider", id: string) => void) {
  const provider = (id: string): Provider | null => {
    const r = db.query<Row, [string]>("SELECT * FROM providers WHERE id = ?").get(id);
    return r ? toProvider(r) : null;
  };
  return {
    provider,

    providers(): Provider[] {
      return db.query<Row, []>("SELECT * FROM providers ORDER BY created_at, id").all().map(toProvider);
    },

    createProvider(o: { kind: ProviderKind; name: string; url: string; apiKey: string | null; options: ProviderOptions }): Provider {
      const id = newId("m");
      db.run("INSERT INTO providers (id, home_id, kind, name, url, api_key, options, created_at) VALUES (?, 'home', ?, ?, ?, ?, ?, ?)", [
        id,
        o.kind,
        o.name,
        o.url,
        o.apiKey,
        JSON.stringify(o.options),
        now(),
      ]);
      changed("provider", id);
      return provider(id)!;
    },

    /** `apiKey` undefined keeps the stored key; null removes it. */
    updateProvider(id: string, o: { name: string; url: string; apiKey?: string | null; options: ProviderOptions }) {
      db.run(`UPDATE providers SET name = ?, url = ?, options = ?${o.apiKey !== undefined ? ", api_key = ?" : ""} WHERE id = ?`, [
        o.name,
        o.url,
        JSON.stringify(o.options),
        ...(o.apiKey !== undefined ? [o.apiKey] : []),
        id,
      ]);
      changed("provider", id);
    },

    deleteProvider(id: string): boolean {
      const ok = db.run("DELETE FROM providers WHERE id = ?", [id]).changes === 1;
      if (ok) changed("provider", id);
      return ok;
    },
  };
}
