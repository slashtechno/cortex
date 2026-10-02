// Builds a legacy (pre-rewrite, main-branch-shaped) database by hand — the old schema's final
// shape after every migration that ever landed on main (mode/enabled->status, no job_id) — then
// runs the importer against it and asserts the new-shaped result. Not a live-model test: this is
// pure data transformation, no run/loop.ts involvement.
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const { importLegacyDataDir, commitLegacyImport } = await import("../src/db/import-legacy.ts");

function createLegacyDb(path: string) {
  const db = new Database(path, { create: true });
  db.exec(`
    CREATE TABLE jobs (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, cron TEXT NOT NULL, goal TEXT NOT NULL,
      provider TEXT, model TEXT, mode TEXT NOT NULL DEFAULT 'basic',
      status TEXT NOT NULL DEFAULT 'approved', run_once INTEGER NOT NULL DEFAULT 0,
      retry_pending INTEGER NOT NULL DEFAULT 0, last_run_at TEXT, next_run_at TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE sessions (
      id TEXT PRIMARY KEY, user TEXT NOT NULL DEFAULT 'default', title TEXT,
      status TEXT NOT NULL, mode TEXT NOT NULL DEFAULT 'basic', provider TEXT NOT NULL, model TEXT NOT NULL,
      trigger TEXT NOT NULL DEFAULT 'chat', real_browser_enabled INTEGER NOT NULL DEFAULT 0,
      heartbeat_enabled INTEGER NOT NULL DEFAULT 0, heartbeat_interval_minutes INTEGER NOT NULL DEFAULT 30,
      heartbeat_last_fired_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, reasoning_effort TEXT
    );
    CREATE TABLE events (
      session_id TEXT NOT NULL, seq INTEGER NOT NULL, type TEXT NOT NULL, payload TEXT NOT NULL, ts TEXT NOT NULL,
      PRIMARY KEY (session_id, seq)
    ) WITHOUT ROWID;
  `);
  return db;
}

test("importLegacyDataDir transforms old-shaped jobs/sessions/events into the new schema", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "cortex-legacy-import-"));
  const legacy = createLegacyDb(join(dataDir, "cortex.db"));

  const now = new Date().toISOString();
  const jobAId = randomUUID();
  legacy
    .query(
      `INSERT INTO jobs (id, name, cron, goal, provider, model, mode, status, run_once, retry_pending, last_run_at, next_run_at, created_at)
       VALUES (?, 'job-a', '0 8 * * *', 'do the thing', NULL, NULL, 'basic', 'approved', 0, 0, NULL, ?, ?)`
    )
    .run(jobAId, now, now);

  const chatSessionId = randomUUID();
  const matchedSessionId = randomUUID();
  const ghostSessionId = randomUUID();
  legacy
    .query(
      `INSERT INTO sessions (id, user, title, status, mode, provider, model, trigger, created_at, updated_at)
       VALUES (?, 'default', NULL, 'FINISHED', 'basic', 'ollama-cloud', 'deepseek-v4.1-flash', 'chat', ?, ?)`
    )
    .run(chatSessionId, now, now);
  legacy
    .query(
      `INSERT INTO sessions (id, user, title, status, mode, provider, model, trigger, created_at, updated_at)
       VALUES (?, 'default', 'job-a', 'FINISHED', 'basic', 'ollama-cloud', 'deepseek-v4.1-flash', 'scheduled', ?, ?)`
    )
    .run(matchedSessionId, now, now);
  // Simulates a run_once job that already fired and self-deleted — no matching jobs row exists.
  legacy
    .query(
      `INSERT INTO sessions (id, user, title, status, mode, provider, model, trigger, created_at, updated_at)
       VALUES (?, 'default', 'ghost-job', 'FINISHED', 'basic', 'ollama-cloud', 'deepseek-v4.1-flash', 'scheduled', ?, ?)`
    )
    .run(ghostSessionId, now, now);

  legacy
    .query(`INSERT INTO events VALUES (?, 1, 'user.message', ?, ?)`)
    .run(chatSessionId, JSON.stringify({ type: "user.message", text: "find the searchable needle" }), now);
  legacy
    .query(`INSERT INTO events VALUES (?, 1, 'user.message', ?, ?)`)
    .run(matchedSessionId, JSON.stringify({ type: "user.message", text: "go" }), now);
  legacy
    .query(`INSERT INTO events VALUES (?, 2, 'assistant.delta', ?, ?)`)
    .run(matchedSessionId, JSON.stringify({ type: "assistant.delta", text: "wor" }), now);
  legacy
    .query(`INSERT INTO events VALUES (?, 3, 'assistant.message', ?, ?)`)
    .run(matchedSessionId, JSON.stringify({ type: "assistant.message", text: "done" }), now);
  // A pre-existing gap confirmed against the real live DB: event rows whose session_id has no
  // matching sessions row at all (from some past cleanup path, not something the importer should
  // ever crash on). "orphan-session" here was never inserted into sessions above.
  legacy
    .query(`INSERT INTO events VALUES ('orphan-session', 1, 'user.message', ?, ?)`)
    .run(JSON.stringify({ type: "user.message", text: "orphaned" }), now);
  legacy.close();

  const summary = importLegacyDataDir(dataDir);
  expect(summary.jobsImported).toBe(1);
  expect(summary.sessionsImported).toBe(3);
  expect(summary.sessionsMatchedToJob).toBe(1); // only the "job-a"-titled session, not the ghost
  expect(summary.eventsImported).toBe(3); // 2 user/assistant.message + 1 assistant.message; delta dropped
  expect(summary.eventsDroppedDeltas).toBe(1);
  expect(summary.eventsDroppedOrphaned).toBe(1);

  await commitLegacyImport(dataDir);

  const newDb = new Database(join(dataDir, "cortex.db"), { readonly: true });
  const jobRow = newDb.query<{ id: string }, [string]>("SELECT id FROM jobs WHERE name = ?").get("job-a");
  expect(jobRow?.id).toBe(jobAId);

  const matched = newDb
    .query<{ job_id: string | null }, [string]>("SELECT job_id FROM sessions WHERE id = ?")
    .get(matchedSessionId);
  expect(matched?.job_id).toBe(jobAId);

  const ghost = newDb
    .query<{ job_id: string | null }, [string]>("SELECT job_id FROM sessions WHERE id = ?")
    .get(ghostSessionId);
  expect(ghost?.job_id).toBeNull();

  const chat = newDb
    .query<{ job_id: string | null }, [string]>("SELECT job_id FROM sessions WHERE id = ?")
    .get(chatSessionId);
  expect(chat?.job_id).toBeNull();

  const deltaRows = newDb
    .query<{ type: string }, [string]>("SELECT type FROM events WHERE session_id = ? AND type = 'assistant.delta'")
    .all(matchedSessionId);
  expect(deltaRows.length).toBe(0);

  const ftsHit = newDb
    .query<{ session_id: string }, [string]>("SELECT session_id FROM events_fts WHERE text MATCH ?")
    .all("needle");
  expect(ftsHit.some((r) => r.session_id === chatSessionId)).toBe(true);

  // The pre-import original is preserved, not silently discarded.
  expect(Bun.file(join(dataDir, "cortex.db.pre-import.bak")).size).toBeGreaterThan(0);

  newDb.close();
});
