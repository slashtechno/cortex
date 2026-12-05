-- migrate:up

-- The vault header: the key is derived from the vault password with this salt; `vault_check` proves the password is right.
ALTER TABLE home ADD COLUMN vault_salt TEXT;
ALTER TABLE home ADD COLUMN vault_iterations INTEGER;
ALTER TABLE home ADD COLUMN vault_check TEXT;

CREATE TABLE providers (
  id TEXT PRIMARY KEY,
  home_id TEXT NOT NULL REFERENCES home(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('ollama','ollama-cloud','openai-compatible')),
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  -- Sealed with the vault key; app-only, never offered to commands.
  api_key TEXT,
  -- Read only by this kind's adapter (num_ctx and keep_alive for an Ollama server the user runs).
  options TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE INDEX providers_home ON providers(home_id);

-- Model choices: each is a provider and a model id on it.
ALTER TABLE home ADD COLUMN default_provider_id TEXT REFERENCES providers(id) ON DELETE SET NULL;
ALTER TABLE home ADD COLUMN default_model TEXT;
ALTER TABLE home ADD COLUMN background_provider_id TEXT REFERENCES providers(id) ON DELETE SET NULL;
ALTER TABLE home ADD COLUMN background_model TEXT;
ALTER TABLE home ADD COLUMN reviewer_provider_id TEXT REFERENCES providers(id) ON DELETE SET NULL;
ALTER TABLE home ADD COLUMN reviewer_model TEXT;
-- Web search's optional key, sealed.
ALTER TABLE home ADD COLUMN search_key TEXT;

ALTER TABLE tasks ADD COLUMN provider_id TEXT REFERENCES providers(id) ON DELETE SET NULL;
CREATE INDEX tasks_provider ON tasks(provider_id);
-- Set when a staged action's Apply has recorded its result; an approved staged action without it was cut off mid-apply.
ALTER TABLE actions ADD COLUMN applied_at INTEGER;

ALTER TABLE projects ADD COLUMN mode TEXT NOT NULL DEFAULT 'strict' CHECK (mode IN ('strict','auto'));

-- Secrets a command may name; each is app-only until its shell switch is on.
CREATE TABLE secrets (
  id TEXT PRIMARY KEY,
  home_id TEXT NOT NULL REFERENCES home(id) ON DELETE CASCADE,
  name TEXT NOT NULL UNIQUE,
  value TEXT NOT NULL,
  shell INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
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

-- Auto mode's first layer: a tool name (with * wildcards) and, for bash, a command pattern.
CREATE TABLE rules (
  id TEXT PRIMARY KEY,
  home_id TEXT NOT NULL REFERENCES home(id) ON DELETE CASCADE,
  tool TEXT NOT NULL,
  pattern TEXT,
  verdict TEXT NOT NULL CHECK (verdict IN ('allow','ask','deny')),
  created_at INTEGER NOT NULL
);
CREATE INDEX rules_home ON rules(home_id);

-- MCP servers. `name` is the service part of mcp__<service>__<tool>.
CREATE TABLE connections (
  id TEXT PRIMARY KEY,
  home_id TEXT NOT NULL REFERENCES home(id) ON DELETE CASCADE,
  name TEXT NOT NULL UNIQUE,
  url TEXT NOT NULL,
  auth TEXT NOT NULL CHECK (auth IN ('none','token','oauth')),
  -- Token auth sends the token in this header; Authorization gets "Bearer ".
  header TEXT,
  -- Sealed JSON: the token, or the OAuth client, tokens and pending flow.
  credentials TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','ready','needs_auth','error')),
  error TEXT,
  listed_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX connections_home ON connections(home_id);

-- The tools a connection offered at its last listing, with the user's per-tool policy.
CREATE TABLE connection_tools (
  connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  schema TEXT NOT NULL,
  -- MCP annotations; a tool that is not read-only defaults to destructive and open-world.
  read_only INTEGER NOT NULL DEFAULT 0,
  destructive INTEGER NOT NULL DEFAULT 1,
  open_world INTEGER NOT NULL DEFAULT 1,
  policy TEXT CHECK (policy IN ('allow','ask','deny')),
  PRIMARY KEY (connection_id, name)
) WITHOUT ROWID;

-- Which connections a project offers its tasks; keeps tool lists short for small models.
CREATE TABLE project_connections (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  PRIMARY KEY (project_id, connection_id)
) WITHOUT ROWID;
CREATE INDEX project_connections_connection ON project_connections(connection_id);

-- migrate:down
DROP TABLE project_connections;
DROP TABLE connection_tools;
DROP TABLE connections;
DROP TABLE rules;
DROP TABLE secret_uses;
DROP TABLE secrets;
ALTER TABLE projects DROP COLUMN mode;
ALTER TABLE actions DROP COLUMN applied_at;
DROP INDEX tasks_provider;
ALTER TABLE tasks DROP COLUMN provider_id;
ALTER TABLE home DROP COLUMN search_key;
ALTER TABLE home DROP COLUMN reviewer_model;
ALTER TABLE home DROP COLUMN reviewer_provider_id;
ALTER TABLE home DROP COLUMN background_model;
ALTER TABLE home DROP COLUMN background_provider_id;
ALTER TABLE home DROP COLUMN default_model;
ALTER TABLE home DROP COLUMN default_provider_id;
DROP TABLE providers;
ALTER TABLE home DROP COLUMN vault_check;
ALTER TABLE home DROP COLUMN vault_iterations;
ALTER TABLE home DROP COLUMN vault_salt;
