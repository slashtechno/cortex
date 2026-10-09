-- migrate:up

-- Chats can be grouped into projects; a project is a folder in the box workspace.
CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  -- Folder name under /workspace/projects; fixed at creation, renaming changes only `name`.
  slug TEXT NOT NULL UNIQUE,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

-- The sessions table becomes an index over the run store: the run state itself lives in runs.db.
ALTER TABLE sessions ADD COLUMN conversation_id TEXT;
ALTER TABLE sessions ADD COLUMN runtime TEXT NOT NULL DEFAULT 'pi-durable';
ALTER TABLE sessions ADD COLUMN mode TEXT NOT NULL DEFAULT 'strict' CHECK (mode IN ('strict','auto'));
ALTER TABLE sessions ADD COLUMN project_id TEXT REFERENCES projects(id) ON DELETE SET NULL;
ALTER TABLE sessions ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
-- The chat's folder name under chats/; fixed at creation. A scheduled job's runs share job-<id>.
ALTER TABLE sessions ADD COLUMN folder TEXT;
-- Cached from the run store after each change, for the sidebar. Rebuilt from runs.db at boot.
ALTER TABLE sessions ADD COLUMN last_error TEXT;
ALTER TABLE sessions ADD COLUMN title_source TEXT NOT NULL DEFAULT 'none' CHECK (title_source IN ('none','fallback','model','user'));
CREATE INDEX idx_sessions_project ON sessions(project_id);

-- Which vault entries a shell command may ask for by name. Absent means off.
CREATE TABLE secret_settings (
  name TEXT PRIMARY KEY,
  shell INTEGER NOT NULL DEFAULT 0
);

-- One row per time a command received a secret.
CREATE TABLE secret_uses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  session_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  call_id TEXT NOT NULL,
  used_at TEXT NOT NULL
);
CREATE INDEX idx_secret_uses_name ON secret_uses(name, used_at);

-- Derived from the run store when a chat settles (search_chats); rebuildable, never read as the record.
CREATE VIRTUAL TABLE chat_fts USING fts5(
  session_id UNINDEXED,
  role UNINDEXED,
  text,
  tokenize = 'porter unicode61'
);

ALTER TABLE jobs ADD COLUMN mode TEXT NOT NULL DEFAULT 'strict' CHECK (mode IN ('strict','auto'));
ALTER TABLE jobs ADD COLUMN project_id TEXT;

-- migrate:down
ALTER TABLE jobs DROP COLUMN project_id;
ALTER TABLE jobs DROP COLUMN mode;
DROP TABLE chat_fts;
DROP INDEX idx_secret_uses_name;
DROP TABLE secret_uses;
DROP TABLE secret_settings;
DROP INDEX idx_sessions_project;
ALTER TABLE sessions DROP COLUMN title_source;
ALTER TABLE sessions DROP COLUMN last_error;
ALTER TABLE sessions DROP COLUMN folder;
ALTER TABLE sessions DROP COLUMN archived;
ALTER TABLE sessions DROP COLUMN project_id;
ALTER TABLE sessions DROP COLUMN mode;
ALTER TABLE sessions DROP COLUMN runtime;
ALTER TABLE sessions DROP COLUMN conversation_id;
DROP TABLE projects;
