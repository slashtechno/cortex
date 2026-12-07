-- migrate:up

-- Settings and internal secrets live on the one home row.
ALTER TABLE home ADD COLUMN password_hash TEXT;
-- Null until the first successful sign-in; the login page says where to find the password until then.
ALTER TABLE home ADD COLUMN first_login_at INTEGER;
ALTER TABLE home ADD COLUMN box_token TEXT;
ALTER TABLE home ADD COLUMN session_days INTEGER NOT NULL DEFAULT 30;

ALTER TABLE tasks ADD COLUMN mode TEXT NOT NULL DEFAULT 'strict' CHECK (mode IN ('strict','auto'));
ALTER TABLE tasks ADD COLUMN epoch INTEGER NOT NULL DEFAULT 0;

CREATE TABLE actions (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  run_id TEXT REFERENCES runs(id) ON DELETE SET NULL,
  call_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  args TEXT NOT NULL,
  -- The seq of the tool.gated event; edit-and-retry expires actions past its cut.
  seq INTEGER NOT NULL,
  waits TEXT NOT NULL DEFAULT 'ask' CHECK (waits IN ('ask','stage')),
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','denied','expired')),
  verdict TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  settled_at INTEGER,
  expires_at INTEGER
);
CREATE INDEX actions_task ON actions(task_id, state);
CREATE INDEX actions_run ON actions(run_id);

CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  home_id TEXT NOT NULL REFERENCES home(id) ON DELETE CASCADE,
  session_hash TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX devices_home ON devices(home_id);

-- Cascades walk these; without them a task delete scans every event once per run.
CREATE INDEX runs_task ON runs(task_id);
CREATE INDEX events_run ON events(run_id);
CREATE INDEX tasks_project ON tasks(project_id);

-- migrate:down
DROP INDEX tasks_project;
DROP INDEX events_run;
DROP INDEX runs_task;
DROP TABLE devices;
DROP TABLE actions;
ALTER TABLE tasks DROP COLUMN epoch;
ALTER TABLE tasks DROP COLUMN mode;
ALTER TABLE home DROP COLUMN session_days;
ALTER TABLE home DROP COLUMN box_token;
ALTER TABLE home DROP COLUMN first_login_at;
ALTER TABLE home DROP COLUMN password_hash;
