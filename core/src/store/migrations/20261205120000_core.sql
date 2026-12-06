-- migrate:up

CREATE TABLE home (
  id TEXT PRIMARY KEY CHECK (id = 'home'),
  created_at INTEGER NOT NULL
);

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  home_id TEXT NOT NULL REFERENCES home(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  is_home INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
-- At most one Home project.
CREATE UNIQUE INDEX projects_one_home ON projects(is_home) WHERE is_home = 1;

CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'chat' CHECK (kind IN ('chat','updates','child','routine_run')),
  title TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE runs (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  trigger TEXT NOT NULL CHECK (trigger IN ('message','wake','job','action','resume')),
  attended INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','parked','done','error','aborted')),
  owner TEXT,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);
-- One live run per task.
CREATE UNIQUE INDEX runs_one_live ON runs(task_id) WHERE status IN ('queued','running','parked');

CREATE TABLE events (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  run_id TEXT REFERENCES runs(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  data TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (task_id, seq)
) WITHOUT ROWID;

-- Makes a resent message a no-op.
CREATE TABLE request_ids (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  PRIMARY KEY (task_id, request_id)
) WITHOUT ROWID;

-- migrate:down
DROP TABLE request_ids;
DROP TABLE events;
DROP TABLE runs;
DROP TABLE tasks;
DROP TABLE projects;
DROP TABLE home;
