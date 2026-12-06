-- migrate:up

-- A port in the box opens at its own hostname with no sign-in of its own, so there are no app sessions.
DROP TABLE app_sessions;

-- migrate:down
CREATE TABLE app_sessions (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  host TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX app_sessions_job ON app_sessions(job_id);
