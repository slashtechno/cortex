-- migrate:up

-- journal_mode is set in client.ts, not here: this runs on every boot, and a pragma here would override it.
-- Tables are IF NOT EXISTS so the migration coexists with databases created before dbmate; it never alters an existing table.

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  cron TEXT NOT NULL,
  goal TEXT NOT NULL,
  provider TEXT,
  model TEXT,
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved','deactivated')),
  -- A one-shot job deletes itself after its single run instead of advancing next_run_at.
  run_once INTEGER NOT NULL DEFAULT 0,
  retry_pending INTEGER NOT NULL DEFAULT 0,
  last_run_at TEXT,
  next_run_at TEXT,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_name ON jobs(name);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user TEXT NOT NULL DEFAULT 'default',  -- single-user app: always 'default'
  title TEXT,
  -- PAUSED is never set; removing it from the CHECK needs a table rebuild.
  status TEXT NOT NULL CHECK (status IN ('IDLE','RUNNING','WAITING_FOR_CONFIRMATION','PAUSED','FINISHED','ERROR')),
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  reasoning_effort TEXT,
  trigger TEXT NOT NULL DEFAULT 'chat' CHECK (trigger IN ('chat','scheduled','heartbeat')),
  -- Ties each scheduled firing's session back to its job. SET NULL because a one-shot job deletes itself
  -- right after creating its session, and deleting a job must keep its run history.
  job_id TEXT REFERENCES jobs(id) ON DELETE SET NULL,
  real_browser_enabled INTEGER NOT NULL DEFAULT 0,
  -- Per-session heartbeat: when enabled, this session continues itself on this interval.
  heartbeat_enabled INTEGER NOT NULL DEFAULT 0,
  heartbeat_interval_minutes INTEGER NOT NULL DEFAULT 30,
  heartbeat_last_fired_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_job_id ON sessions(job_id);

-- Append-only event log. CASCADE makes orphaned events unrepresentable.
CREATE TABLE IF NOT EXISTS events (
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,        -- per-session monotonic, allocated inside BEGIN IMMEDIATE
  type TEXT NOT NULL,
  payload TEXT NOT NULL,       -- JSON, shape validated by shared/src/events.ts per type
  ts TEXT NOT NULL,
  PRIMARY KEY (session_id, seq)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_events_session_ts ON events(session_id, ts);

-- Full-text index over user/assistant message text for search_chats. db/events.ts appendEvent fills it.
CREATE VIRTUAL TABLE IF NOT EXISTS events_fts USING fts5(
  session_id UNINDEXED,
  seq UNINDEXED,
  text,
  tokenize = 'porter unicode61'
);

-- FTS5 tables cannot hold a foreign key, so this trigger removes the FTS row whenever an events row
-- leaves, including through a session's cascade delete.
CREATE TRIGGER IF NOT EXISTS events_fts_cleanup AFTER DELETE ON events BEGIN
  DELETE FROM events_fts WHERE session_id = old.session_id AND seq = old.seq;
END;

-- Vault-touching skills are approved once, at skill approval (dir_hash); there is no per-session approval table.
CREATE TABLE IF NOT EXISTS skills (
  name TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('proposed','approved','deactivated')),
  dir_hash TEXT NOT NULL,
  required_secrets TEXT NOT NULL DEFAULT '[]',
  optional_secrets TEXT NOT NULL DEFAULT '[]',
  proposed_at TEXT NOT NULL,
  approved_at TEXT
);

-- Opaque bearer tokens for cookie auth; only the sha256 of a token is stored, and revocation is a DELETE.
CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('session','trust')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS processes (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  pid INTEGER NOT NULL,
  command TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT
);

-- migrate:down
DROP TABLE IF EXISTS processes;
DROP TABLE IF EXISTS auth_sessions;
DROP TABLE IF EXISTS skills;
DROP TRIGGER IF EXISTS events_fts_cleanup;
DROP TABLE IF EXISTS events_fts;
DROP INDEX IF EXISTS idx_events_session_ts;
DROP TABLE IF EXISTS events;
DROP INDEX IF EXISTS idx_sessions_job_id;
DROP TABLE IF EXISTS sessions;
DROP INDEX IF EXISTS idx_jobs_name;
DROP TABLE IF EXISTS jobs;
