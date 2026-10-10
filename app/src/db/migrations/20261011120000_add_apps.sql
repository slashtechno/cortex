-- migrate:up

-- Hosted mini-apps. status is the wanted state: proposed (waiting for approval), running or stopped.
CREATE TABLE apps (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  command TEXT NOT NULL,
  directory TEXT NOT NULL,
  port INTEGER NOT NULL UNIQUE,
  session_id TEXT,
  status TEXT NOT NULL DEFAULT 'proposed',
  created_at TEXT NOT NULL
);

-- migrate:down
DROP TABLE apps;
