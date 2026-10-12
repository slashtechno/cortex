-- migrate:up

-- Short facts the agent saved. A NULL project means the fact is about the user in general.
CREATE TABLE memory (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_memory_project ON memory(project_id);

-- migrate:down
DROP INDEX idx_memory_project;
DROP TABLE memory;
