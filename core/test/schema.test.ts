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
    expect(fts.sort()).toEqual(["chat_fts", "chat_tri", "notes_fts"]);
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

test("dropping the secrets switch keeps a secret that was on and deletes one that was off, with its uses", () => {
  const { store, done } = migratedFrom("20261216100000", (old) => {
    old.run("INSERT INTO secrets (id, home_id, name, value, shell, created_at, updated_at) VALUES ('s_on', 'home', 'ON_KEY', 'sealed', 1, 1, 1), ('s_off', 'home', 'OFF_KEY', 'sealed', 0, 1, 1)");
    old.run("INSERT INTO secret_uses (secret_id, tool, call_id, at) VALUES ('s_on', 'bash', 'c1', 1), ('s_off', 'bash', 'c2', 1)");
  });
  try {
    expect(store.secretList().map((s) => s.name)).toEqual(["ON_KEY"]);
    expect(store.secretByName("OFF_KEY")).toBeNull();
    expect(store.db.query("SELECT secret_id FROM secret_uses").all()).toEqual([{ secret_id: "s_on" }]);
  } finally {
    done();
  }
});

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

test("wakes become schedules: rows, task kinds, run triggers and the log keep working under the new names", () => {
  const { store, done } = migratedFrom("20261219110000", (old) => {
    old.run("INSERT INTO tasks (id, project_id, kind, title, model, created_at, updated_at) VALUES ('t_chat', 'p_home', 'chat', 'Chat', 'm', 1, 1)");
    old.run(
      `INSERT INTO wakes (id, project_id, created_by, title, instruction, schedule, target_task_id, created_at, updated_at) VALUES ('w_1', 'p_home', 'user', 'Check', 'Check it.', '{"kind":"once","at":5}', 't_chat', 1, 1)`,
    );
    old.run("INSERT INTO tasks (id, project_id, kind, wake_id, title, model, created_at, updated_at) VALUES ('t_run', 'p_home', 'routine_run', 'w_1', 'Run', 'm', 1, 1)");
    old.run("INSERT INTO runs (id, task_id, trigger, status, created_at) VALUES ('r_1', 't_chat', 'wake', 'done', 1)");
    const ev = (seq: number, type: string, data: object) => old.run("INSERT INTO events (task_id, seq, type, data, at) VALUES ('t_chat', ?, ?, ?, 1)", [seq, type, JSON.stringify(data)]);
    ev(1, "run.started", { runId: "r_1", trigger: "wake", model: "m", attended: false });
    ev(2, "notice", { source: "wake", ref: "w_1", text: "Due.", wake: { id: "w_1", kind: "follow-up", title: "Check", instruction: "Check it." } });
    ev(3, "message.assistant", { runId: "r_1", text: "", toolCalls: [{ callId: "c", tool: "wake", args: {} }] });
    ev(4, "post", { text: "1 new.", label: "watch", title: "W", wakeId: "w_1", notify: true });
  });
  try {
    expect(store.schedule("w_1")).toMatchObject({ timing: { kind: "once", at: 5 }, targetTaskId: "t_chat" });
    expect(store.task("t_run")).toMatchObject({ kind: "scheduled", scheduleId: "w_1" });
    expect(store.db.query("SELECT trigger FROM runs").all()).toEqual([{ trigger: "schedule" }]);
    const data = store.db
      .query<{ data: string }, []>("SELECT data FROM events WHERE task_id = 't_chat' ORDER BY seq")
      .all()
      .map((r) => JSON.parse(r.data));
    expect(data[0]).toMatchObject({ trigger: "schedule" });
    expect(data[1]).toEqual({ source: "schedule", ref: "w_1", text: "Due.", schedule: { id: "w_1", kind: "follow-up", title: "Check", instruction: "Check it." } });
    expect(data[2].toolCalls[0].tool).toBe("schedule");
    expect(data[3]).toEqual({ text: "1 new.", label: "watch", title: "W", scheduleId: "w_1", notify: true });
  } finally {
    done();
  }
});

test("chat trigrams index the messages and replies saved before the migration", () => {
  const { store, done } = migratedFrom("20261221100000", (old) => {
    old.run("INSERT INTO tasks (id, project_id, kind, title, model, created_at, updated_at) VALUES ('t_chat', 'p_home', 'chat', 'Chat', 'm', 1, 1)");
    old.run("INSERT INTO events (task_id, seq, type, data, at) VALUES ('t_chat', 1, 'message.user', ?, 1)", [JSON.stringify({ text: "Restore the kubernetes backup", requestId: "q" })]);
  });
  try {
    expect(store.chatTrigramHits("kubernets", {}, 5)).toMatchObject([{ taskId: "t_chat", seq: 1, role: "user" }]);
  } finally {
    done();
  }
});
