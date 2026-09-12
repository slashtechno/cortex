-- migrate:up

-- journal_mode is set once in client.ts, not here — this migration runs on
-- every boot (dbmate no-ops if already applied), and repeating the pragma
-- here would silently override client.ts's DELETE-mode choice back to WAL.

-- Rewrite-branch schema: no format-compatibility constraint with the prior
-- schema (data continuity is handled by a one-time importer, not by keeping
-- this shape frozen — see db/import-legacy.ts). Sessions no longer carry a
-- basic/ask/dangerous mode: the three-tier trust model (sandboxed/vault/egress
-- — see permissions/tiers.ts) replaces the mode ladder outright, so there is
-- nothing per-session left to configure there.
--
-- Filename/version deliberately does NOT reuse 20260816000000 (the pre-rewrite schema's own first
-- migration's version string) even though this file replaces it — confirmed by hand against a copy
-- of the live database that reusing it makes dbmate treat this migration as "already applied" on any
-- pre-existing install (it matches a version string already sitting in that install's own
-- schema_migrations table), silently skipping every statement below. Every CREATE TABLE here is
-- also IF NOT EXISTS, so even with a fresh version string, this migration alone does NOT transform
-- an existing old-shape table (job_id, dropped `mode` column, etc. still wouldn't materialize) —
-- that's what the one-time importer has to do explicitly (rename the old table away, create fresh,
-- copy+transform data across), not something a plain migration can paper over.

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  cron TEXT NOT NULL,
  goal TEXT NOT NULL,
  provider TEXT,
  model TEXT,
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved','deactivated')),
  -- A one-shot job deletes itself after its single run (see tick.ts's runJob)
  -- instead of advancing next_run_at forward like a recurring job does.
  run_once INTEGER NOT NULL DEFAULT 0,
  retry_pending INTEGER NOT NULL DEFAULT 0,
  last_run_at TEXT,
  next_run_at TEXT,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_name ON jobs(name);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user TEXT NOT NULL DEFAULT 'default',
  title TEXT,
  status TEXT NOT NULL CHECK (status IN ('IDLE','RUNNING','WAITING_FOR_CONFIRMATION','PAUSED','FINISHED','ERROR')),
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  reasoning_effort TEXT,
  trigger TEXT NOT NULL DEFAULT 'chat' CHECK (trigger IN ('chat','scheduled','heartbeat')),
  -- Native from day one, not an ALTER TABLE bolted on later: a scheduled job's each firing is its
  -- own session row (createSession is called fresh per tick, see scheduler/tick.ts), and this is
  -- the one thing that ties N such rows back to the job that spawned them — the only key the old
  -- schema had for this was a matching `title` string, confirmed to cause "N stuck approvals for
  -- one job" reading as N unrelated sessions in the sidebar.
  -- ON DELETE SET NULL: a one-shot job deletes itself right after creating its session (see
  -- tick.ts's runJob), which would otherwise violate this FK the instant a run_once job fires —
  -- and more generally, deleting a job should never take that job's run history down with it.
  job_id TEXT REFERENCES jobs(id) ON DELETE SET NULL,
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

CREATE INDEX IF NOT EXISTS idx_sessions_job_id ON sessions(job_id);

-- Append-only event log: one row per event, no updates/deletes except a future
-- retention sweep (sessions age out after N days — config value, not built yet).
-- ON DELETE CASCADE: a session's events cannot outlive the session row itself, full stop — not an
-- ordering discipline callers have to get right (delete events, then the session). The old system
-- had no such guarantee, relied entirely on every deletion path remembering to clean up events
-- first, and a live copy of its data was found (during this rewrite's Phase 4 cutover check) to
-- carry 20 event rows whose session_id pointed at nothing. A database constraint that makes the
-- bad state unrepresentable beats a comment asking future code to remember.
CREATE TABLE IF NOT EXISTS events (
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,        -- per-session monotonic, allocated inside BEGIN IMMEDIATE
  type TEXT NOT NULL,
  payload TEXT NOT NULL,       -- JSON, shape validated by shared/src/events.ts per type
  ts TEXT NOT NULL,
  PRIMARY KEY (session_id, seq)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_events_session_ts ON events(session_id, ts);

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

-- FTS5 virtual tables can't carry a real foreign key, so events_fts can't get an ON DELETE CASCADE
-- of its own — this trigger is the equivalent guarantee: any row leaving `events`, for ANY reason
-- (a direct DELETE, or a cascade from the session's own deletion above), takes its FTS row with it
-- in the same statement. Callers no longer need to remember to call a separate "clean up FTS too"
-- function in the right order — db/events.ts's old deleteFtsRows helper existed solely to be that
-- reminder, and is gone now that the database enforces it instead.
CREATE TRIGGER IF NOT EXISTS events_fts_cleanup AFTER DELETE ON events BEGIN
  DELETE FROM events_fts WHERE session_id = old.session_id AND seq = old.seq;
END;

-- No capability_approvals table: under the three-tier model there is nothing to durably approve
-- per session/bucket. Sandboxed tools need no approval, vault-touching skills are approved once
-- at skill-approval time (skills.dir_hash below), and egress calls are classified per-call, not
-- pre-approved.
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
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  pid INTEGER NOT NULL,
  command TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT
);

-- migrate:down
