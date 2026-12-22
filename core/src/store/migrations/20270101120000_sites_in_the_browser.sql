-- migrate:up
-- The user allows sites in their own browser, which keeps the list.
DROP TABLE grants;
-- migrate:down
CREATE TABLE grants (
  id TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE UNIQUE INDEX grants_one ON grants(connection_id, scope, ifnull(task_id, ''));
CREATE INDEX grants_task ON grants(task_id);
