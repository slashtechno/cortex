// Every table hangs off the home row through NOT NULL cascading keys, so deleting an owner can never leave an orphan.
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStore } from "../src/store/index.ts";

const EXEMPT = new Set(["home", "schema_migrations"]);
// FTS5 tables and their shadow tables are search indexes over rows that are themselves owned.
const FTS_SHADOW = ["data", "idx", "docsize", "config", "content"];

test("every table reaches home through NOT NULL ON DELETE CASCADE keys", () => {
  const dir = mkdtempSync(join(tmpdir(), "cortex-next-"));
  const { db, close } = createStore(join(dir, "cortex.db"));
  try {
    const all = db.query<{ name: string; sql: string }, []>("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all();
    const fts = all.filter((t) => /^CREATE VIRTUAL TABLE .* USING fts5/i.test(t.sql)).map((t) => t.name);
    expect(fts.sort()).toEqual(["chat_fts", "notes_fts"]);
    const index = new Set(fts.flatMap((f) => [f, ...FTS_SHADOW.map((s) => `${f}_${s}`)]));
    const tables = all.map((t) => t.name).filter((t) => !index.has(t));
    const owner = new Map<string, string>();
    for (const table of tables) {
      if (EXEMPT.has(table)) continue;
      const keys = db.query<{ table: string; from: string; on_delete: string }, []>(`PRAGMA foreign_key_list(${table})`).all();
      const cols = db.query<{ name: string; notnull: number }, []>(`PRAGMA table_info(${table})`).all();
      for (const k of keys) expect([`${table}.${k.from}`, k.on_delete]).toEqual([`${table}.${k.from}`, expect.stringMatching(/^(CASCADE|SET NULL)$/)]);
      const parent = keys.find((k) => k.on_delete === "CASCADE" && cols.find((c) => c.name === k.from)?.notnull);
      expect(parent ? table : `${table} has no NOT NULL cascading owner`).toBe(table);
      owner.set(table, parent!.table);
    }
    for (const table of owner.keys()) {
      let t = table;
      for (let hops = 0; t !== "home"; hops++) {
        expect(hops).toBeLessThan(20);
        t = owner.get(t)!;
      }
    }
  } finally {
    close();
    rmSync(dir, { recursive: true, force: true });
  }
});
