-- migrate:up

-- Limits for background work and Trash; recommended values live in core's settings module.
ALTER TABLE home ADD COLUMN jobs_per_task INTEGER NOT NULL DEFAULT 10;
ALTER TABLE home ADD COLUMN job_minutes INTEGER NOT NULL DEFAULT 30;
ALTER TABLE home ADD COLUMN job_log_mb INTEGER NOT NULL DEFAULT 50;
ALTER TABLE home ADD COLUMN job_runs_in_a_row INTEGER NOT NULL DEFAULT 5;
ALTER TABLE home ADD COLUMN trash_days INTEGER NOT NULL DEFAULT 30;

-- A child task belongs to its parent: deleting the parent deletes it.
ALTER TABLE tasks ADD COLUMN parent_id TEXT REFERENCES tasks(id) ON DELETE CASCADE;
CREATE INDEX tasks_parent ON tasks(parent_id);

-- runs gains the `child` trigger and token counts; SQLite changes a CHECK only by rebuilding the table.
CREATE TABLE runs_new (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  trigger TEXT NOT NULL CHECK (trigger IN ('message','wake','job','child','action','resume')),
  attended INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','parked','done','error','aborted')),
  owner TEXT,
  created_at INTEGER NOT NULL,
  finished_at INTEGER,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0
);
INSERT INTO runs_new (id, task_id, trigger, attended, status, owner, created_at, finished_at)
  SELECT id, task_id, trigger, attended, status, owner, created_at, finished_at FROM runs;
DROP TABLE runs;
ALTER TABLE runs_new RENAME TO runs;
CREATE UNIQUE INDEX runs_one_live ON runs(task_id) WHERE status IN ('queued','running','parked');
CREATE INDEX runs_task ON runs(task_id);
CREATE INDEX runs_created ON runs(created_at);

CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
  command TEXT NOT NULL,
  name TEXT,
  port INTEGER,
  keep INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'running' CHECK (state IN ('running','done','failed','stopped','lost')),
  exit_code INTEGER,
  -- Relative to the box root; the box writes `<log_path>.exit` when the command ends.
  log_path TEXT NOT NULL,
  log_bytes INTEGER NOT NULL DEFAULT 0,
  -- The task was told it ended (by a notice or a `job` call).
  notified INTEGER NOT NULL DEFAULT 0,
  -- Where the model's next `job read` starts, and how much of the log the UI has shown.
  model_cursor INTEGER NOT NULL DEFAULT 0,
  ui_cursor INTEGER NOT NULL DEFAULT 0,
  -- Set when someone asked it to stop, so a killed job reads as stopped rather than failed.
  stop_reason TEXT,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  expires_at INTEGER
);
CREATE INDEX jobs_project ON jobs(project_id);
CREATE INDEX jobs_task ON jobs(task_id, state);

-- migrate:down
DROP TABLE jobs;
DROP INDEX tasks_parent;
ALTER TABLE tasks DROP COLUMN parent_id;
ALTER TABLE home DROP COLUMN trash_days;
ALTER TABLE home DROP COLUMN job_runs_in_a_row;
ALTER TABLE home DROP COLUMN job_log_mb;
ALTER TABLE home DROP COLUMN job_minutes;
ALTER TABLE home DROP COLUMN jobs_per_task;
