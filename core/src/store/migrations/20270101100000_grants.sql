-- migrate:up
-- What the user lets a connection reach: a scope (a site, for their browser), always or in one task.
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
-- migrate:down
DROP TABLE grants;
