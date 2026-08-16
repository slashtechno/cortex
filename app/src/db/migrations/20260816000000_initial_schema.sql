-- migrate:up

-- journal_mode is set once in client.ts, not here — this migration runs on
-- every boot (dbmate no-ops if already applied), and repeating the pragma
-- here would silently override client.ts's DELETE-mode choice back to WAL.

-- Consolidates what used to be schema.sql plus every hand-written ALTER TABLE
-- this schema accumulated over time (client.ts's old addColumnIfMissing) —
-- CREATE TABLE IF NOT EXISTS with the full final column set is a no-op
-- against an existing database that already has these columns, so this one
-- migration correctly bootstraps both a fresh install and an existing one.

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user TEXT NOT NULL DEFAULT 'default',
  title TEXT,
  status TEXT NOT NULL CHECK (status IN ('IDLE','RUNNING','WAITING_FOR_CONFIRMATION','PAUSED','FINISHED','ERROR')),
  mode TEXT NOT NULL DEFAULT 'basic' CHECK (mode IN ('basic','ask','dangerous')),
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  trigger TEXT NOT NULL DEFAULT 'chat' CHECK (trigger IN ('chat','scheduled','heartbeat')),
  real_browser_enabled INTEGER NOT NULL DEFAULT 0,
  -- Per-session heartbeat (replaces the old single global HEARTBEAT.md
  -- mechanism — see scheduler/heartbeat.ts's module docstring): when
  -- enabled, this session's OWN autonomous continuation fires on this
  -- interval, staying in this session's event log (full memory of what it
  -- was doing) rather than spawning a fresh disconnected session each beat.
  heartbeat_enabled INTEGER NOT NULL DEFAULT 0,
  heartbeat_interval_minutes INTEGER NOT NULL DEFAULT 30,
  heartbeat_last_fired_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Append-only event log: one row per event, no updates/deletes except a future
-- retention sweep (sessions age out after N days — config value, not built yet).
CREATE TABLE IF NOT EXISTS events (
  session_id TEXT NOT NULL REFERENCES sessions(id),
  seq INTEGER NOT NULL,        -- per-session monotonic, allocated inside BEGIN IMMEDIATE
  type TEXT NOT NULL,
  payload TEXT NOT NULL,       -- JSON, shape validated by shared/src/events.ts per type
  ts TEXT NOT NULL,
  PRIMARY KEY (session_id, seq)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_events_session_ts ON events(session_id, ts);

CREATE TABLE IF NOT EXISTS capability_approvals (
  session_id TEXT NOT NULL REFERENCES sessions(id),
  capability TEXT NOT NULL,
  approved_at TEXT NOT NULL,
  PRIMARY KEY (session_id, capability)
);

-- Full-text index over chat message text, for the search_chats tool
-- (tools/chatSearch.ts) — real tokenized/ranked search across every
-- session's history, not a LIKE scan. Kept in sync by appendEvent
-- (db/events.ts) inserting alongside the events row itself, since only
-- user.message/assistant.message payloads have indexable text and parsing
-- that out belongs in TS, not a SQL trigger reaching into JSON. FTS5 ships
-- built into Bun's bundled SQLite — no extra dependency.
CREATE VIRTUAL TABLE IF NOT EXISTS events_fts USING fts5(
  session_id UNINDEXED,
  seq UNINDEXED,
  text,
  tokenize = 'porter unicode61'
);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  cron TEXT NOT NULL,
  goal TEXT NOT NULL,
  provider TEXT,
  model TEXT,
  -- Agent-created jobs (schedule_task tool) inherit the CREATING session's
  -- mode, recorded here at creation time — a job must not run unsupervised
  -- at whatever config.auth.default_mode happens to be later (see tools/
  -- scheduleTask.ts). Human-created jobs (Schedule page) default to basic.
  mode TEXT NOT NULL DEFAULT 'basic' CHECK (mode IN ('basic','ask','dangerous')),
  enabled INTEGER NOT NULL DEFAULT 1,
  -- A one-shot job deletes itself after its single run (see tick.ts's runJob)
  -- instead of advancing next_run_at forward like a recurring job does.
  run_once INTEGER NOT NULL DEFAULT 0,
  last_run_at TEXT,
  next_run_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS skills (
  name TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('proposed','approved','deactivated')),
  dir_hash TEXT NOT NULL,
  required_secrets TEXT NOT NULL DEFAULT '[]',
  optional_secrets TEXT NOT NULL DEFAULT '[]',
  proposed_at TEXT NOT NULL,
  approved_at TEXT
);

-- Opaque bearer tokens for cookie auth. Replaces the old system's persisted
-- JWT secret + "purpose" claim trick entirely: with a real table, a session
-- is just a row, "remember this browser" is a second row kind instead of a
-- second token format, and logout/revocation is a DELETE instead of "nothing
-- to revoke it early from Settings" (the old code's own documented gap).
-- Only the sha256 of the token is stored — never the token itself.
CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('session','trust')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS processes (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id),
  pid INTEGER NOT NULL,
  command TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT
);

-- migrate:down
