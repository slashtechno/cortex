-- migrate:up
-- Shell secrets become environment variables: every command in the projects a variable is available in gets it, so naming one and counting its uses go.
DROP TABLE secret_uses;
DROP INDEX secrets_home;
ALTER TABLE secrets RENAME TO variables;
CREATE INDEX variables_home ON variables(home_id);
CREATE TABLE project_variables (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  variable_id TEXT NOT NULL REFERENCES variables(id) ON DELETE CASCADE,
  PRIMARY KEY (project_id, variable_id)
);
CREATE INDEX project_variables_variable ON project_variables(variable_id);
INSERT INTO project_variables (project_id, variable_id) SELECT p.id, v.id FROM projects p, variables v;
ALTER TABLE jobs DROP COLUMN secrets;
-- The local network is open to connections, as it is to commands.
ALTER TABLE connections DROP COLUMN allow_host;

-- migrate:down
ALTER TABLE connections ADD COLUMN allow_host TEXT;
ALTER TABLE jobs ADD COLUMN secrets TEXT NOT NULL DEFAULT '[]';
DROP TABLE project_variables;
DROP INDEX variables_home;
ALTER TABLE variables RENAME TO secrets;
CREATE INDEX secrets_home ON secrets(home_id);
CREATE TABLE secret_uses (
  id INTEGER PRIMARY KEY,
  secret_id TEXT NOT NULL REFERENCES secrets(id) ON DELETE CASCADE,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  tool TEXT NOT NULL,
  call_id TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX secret_uses_secret ON secret_uses(secret_id, at);
CREATE INDEX secret_uses_task ON secret_uses(task_id);
