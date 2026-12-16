-- migrate:up
-- A skill the agent suggested, one per name: a row, so no task reads it from the box before the user keeps it.
CREATE TABLE skill_suggestions (
  name TEXT PRIMARY KEY,
  home_id TEXT NOT NULL REFERENCES home(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  files TEXT NOT NULL DEFAULT '{}',
  source_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
-- migrate:down
DROP TABLE skill_suggestions;
