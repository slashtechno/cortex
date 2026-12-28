// Every table hangs off the home row through NOT NULL cascading keys, so deleting an owner can never leave an orphan.
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveBinary } from "dbmate";
import { createStore } from "../src/store/index.ts";

const EXEMPT = new Set(["home", "schema_migrations"]);
// FTS5 tables and their shadow tables are search indexes over rows that are themselves owned.
const FTS_SHADOW = ["data", "idx", "docsize", "config", "content"];

test("every table reaches home through NOT NULL ON DELETE CASCADE keys", () => {
  const dir = mkdtempSync(join(tmpdir(), "cortex-test-"));
  const { db, close } = createStore(join(dir, "cortex.db"));
  try {
    const all = db.query<{ name: string; sql: string }, []>("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all();
    const fts = all.filter((t) => /^CREATE VIRTUAL TABLE .* USING fts5/i.test(t.sql)).map((t) => t.name);
    expect(fts.sort()).toEqual(["chat_fts", "chat_tri", "memories_fts"]);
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

/** A database migrated up to, not including, the migration with this timestamp, seeded, then opened by the store. */
function migratedFrom(version: string, seed: (old: Database) => void) {
  const dir = mkdtempSync(join(tmpdir(), "cortex-test-"));
  const path = join(dir, "cortex.db");
  const all = join(import.meta.dir, "../src/store/migrations");
  for (const f of readdirSync(all).filter((f) => f < version)) cpSync(join(all, f), join(dir, "before", f));
  const up = Bun.spawnSync([resolveBinary(), "--migrations-dir", join(dir, "before"), "--no-dump-schema", "up"], { env: { ...process.env, DATABASE_URL: `sqlite:${path}` } });
  expect(up.success).toBe(true);
  const old = new Database(path);
  old.run("INSERT OR IGNORE INTO home (id, created_at) VALUES ('home', 1)");
  old.run("INSERT OR IGNORE INTO projects (id, home_id, slug, name, is_home, created_at) VALUES ('p_home', 'home', 'home', 'Home', 1, 1)");
  seed(old);
  old.close();
  const store = createStore(path);
  return { store, done: () => (store.close(), rmSync(dir, { recursive: true, force: true })) };
}

test("Home's feed task goes with its posts, a schedule that continued it stays, and a repeating schedule no longer continues a task while a one-off still does", () => {
  const { store, done } = migratedFrom("20261228100000", (old) => {
    old.run("INSERT INTO tasks (id, project_id, kind, title, model, created_at, updated_at) VALUES ('t_feed', 'p_home', 'home', 'Home', '', 1, 1), ('t_chat', 'p_home', 'chat', 'Hello', 'm', 1, 1)");
    old.run("INSERT INTO events (task_id, seq, type, data, at) VALUES ('t_feed', 1, 'post', '{}', 1)");
    for (const [id, timing, target] of [
      ["w_daily", '{"kind":"cron","expr":"0 9 * * *"}', "t_chat"],
      ["w_once", '{"kind":"once","at":5}', "t_chat"],
      ["w_feed", '{"kind":"once","at":5}', "t_feed"],
    ] as const)
      old.run("INSERT INTO schedules (id, project_id, created_by, title, instruction, timing, target_task_id, created_at, updated_at) VALUES (?, 'p_home', 'user', 'Check', 'Check it.', ?, ?, 1, 1)", [
        id,
        timing,
        target,
      ]);
  });
  try {
    expect(store.db.query("SELECT id, kind FROM tasks").all()).toEqual([{ id: "t_chat", kind: "chat" }]);
    expect(store.db.query("SELECT count(*) AS n FROM events").get()).toEqual({ n: 0 });
    expect(["w_daily", "w_once", "w_feed"].map((id) => store.schedule(id)?.targetTaskId)).toEqual([null, "t_chat", null]);
    expect(() => store.db.run("UPDATE tasks SET kind = 'home' WHERE id = 't_chat'")).toThrow();
  } finally {
    done();
  }
});

test("a connection from before slugs keeps its tools' names", () => {
  const { store, done } = migratedFrom("20270112100000", (old) => {
    old.run("INSERT INTO connections (id, home_id, name, url, created_at) VALUES ('c_1', 'home', 'work_mail', 'https://mail.example/mcp', 1)");
  });
  try {
    expect(store.connection("c_1")).toMatchObject({ slug: "work_mail", name: "work_mail" });
  } finally {
    done();
  }
});
