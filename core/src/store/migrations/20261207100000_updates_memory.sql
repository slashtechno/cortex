-- migrate:up

-- The seeded wakes below hang off Home; on a fresh database this runs before core inserts home, so it does it first.
INSERT OR IGNORE INTO home (id, created_at) VALUES ('home', CAST(unixepoch('subsec') * 1000 AS INTEGER));
INSERT OR IGNORE INTO projects (id, home_id, slug, name, is_home, created_at) VALUES ('p_home', 'home', 'home', 'Home', 1, CAST(unixepoch('subsec') * 1000 AS INTEGER));

-- Quiet hours (HH:MM, both or neither) in `time_zone`, which also places cron schedules; the browser's zone when saved.
ALTER TABLE home ADD COLUMN quiet_start TEXT;
ALTER TABLE home ADD COLUMN quiet_end TEXT;
ALTER TABLE home ADD COLUMN time_zone TEXT;
-- The Web Push identity: the sealed private JWK and its public key.
ALTER TABLE home ADD COLUMN vapid TEXT;
ALTER TABLE home ADD COLUMN vapid_public TEXT;

-- A browser's push subscription; signing it out deletes the row and ends its pushes. `push_tags` are notifications it was sent and not yet cleared.
ALTER TABLE devices ADD COLUMN push TEXT;
ALTER TABLE devices ADD COLUMN push_tags TEXT NOT NULL DEFAULT '[]';

-- A project's default model for new tasks.
ALTER TABLE projects ADD COLUMN provider_id TEXT REFERENCES providers(id) ON DELETE SET NULL;
ALTER TABLE projects ADD COLUMN model TEXT;
CREATE INDEX projects_provider ON projects(provider_id);

-- The one private or local host this connection may reach, switched on by the user.
ALTER TABLE connections ADD COLUMN allow_host TEXT;

-- Watches, follow-ups and routines. `schedule` is JSON (cron, every N minutes, or once at); `source` a stored read call.
CREATE TABLE wakes (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  created_by TEXT NOT NULL CHECK (created_by IN ('user','agent')),
  origin_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  instruction TEXT NOT NULL DEFAULT '',
  filter TEXT NOT NULL DEFAULT '',
  schedule TEXT NOT NULL,
  next_at INTEGER,
  source TEXT,
  -- Ids of source items already seen, newest last.
  cursor TEXT NOT NULL DEFAULT '[]',
  target TEXT NOT NULL CHECK (target IN ('updates','new_task','task')),
  -- A wake aimed at a task goes with that task.
  target_task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
  notify INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_at INTEGER,
  last_status TEXT CHECK (last_status IN ('surfaced','quiet','ran','failed')),
  last_result TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX wakes_due ON wakes(enabled, next_at);
CREATE INDEX wakes_project ON wakes(project_id);
CREATE INDEX wakes_origin ON wakes(origin_task_id);
CREATE INDEX wakes_target ON wakes(target_task_id);

INSERT INTO wakes (id, project_id, created_by, title, instruction, schedule, target, notify, enabled, created_at, updated_at) VALUES
  ('w_brief', 'p_home', 'user', 'Morning brief',
   'Write a short brief for the day: what waits in Needs you, what the watches surfaced since yesterday, and anything due today. At most ten lines.',
   '{"kind":"cron","expr":"0 8 * * *"}', 'updates', 1, 0, CAST(unixepoch('subsec') * 1000 AS INTEGER), CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  ('w_sweep', 'p_home', 'user', 'General sweep',
   'Look through the connected sources for anything that needs attention, and post only what does.',
   '{"kind":"every","minutes":240}', 'updates', 0, 0, CAST(unixepoch('subsec') * 1000 AS INTEGER), CAST(unixepoch('subsec') * 1000 AS INTEGER));

-- A routine run's task keeps its results when the routine is deleted.
ALTER TABLE tasks ADD COLUMN wake_id TEXT REFERENCES wakes(id) ON DELETE SET NULL;
CREATE INDEX tasks_wake ON tasks(wake_id);

-- Memory: instructions and facts, user-wide in Home. `n` is a stable rowid for the search index.
CREATE TABLE notes (
  n INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('instruction','fact')),
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 300),
  origin TEXT NOT NULL CHECK (origin IN ('user','agent')),
  source_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  source_seq INTEGER,
  archived_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX notes_project ON notes(project_id, archived_at);
CREATE INDEX notes_source ON notes(source_task_id);
CREATE VIRTUAL TABLE notes_fts USING fts5(text, content='notes', content_rowid='n', tokenize='porter unicode61');
CREATE TRIGGER notes_ai AFTER INSERT ON notes BEGIN INSERT INTO notes_fts(rowid, text) VALUES (new.n, new.text); END;
CREATE TRIGGER notes_ad AFTER DELETE ON notes BEGIN INSERT INTO notes_fts(notes_fts, rowid, text) VALUES ('delete', old.n, old.text); END;
CREATE TRIGGER notes_au AFTER UPDATE OF text ON notes BEGIN
  INSERT INTO notes_fts(notes_fts, rowid, text) VALUES ('delete', old.n, old.text);
  INSERT INTO notes_fts(rowid, text) VALUES (new.n, new.text);
END;

-- Chat search: user messages and final replies, copied from the log by triggers. Starts empty.
CREATE TABLE chat_docs (
  id INTEGER PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user','assistant')),
  text TEXT NOT NULL
);
CREATE INDEX chat_docs_task ON chat_docs(task_id, seq);
CREATE VIRTUAL TABLE chat_fts USING fts5(text, content='chat_docs', content_rowid='id', tokenize='porter unicode61');
CREATE TRIGGER chat_docs_ai AFTER INSERT ON chat_docs BEGIN INSERT INTO chat_fts(rowid, text) VALUES (new.id, new.text); END;
CREATE TRIGGER chat_docs_ad AFTER DELETE ON chat_docs BEGIN INSERT INTO chat_fts(chat_fts, rowid, text) VALUES ('delete', old.id, old.text); END;
-- A reply with tool calls is a step, not the final text.
CREATE TRIGGER events_chat_ai AFTER INSERT ON events
  WHEN (new.type = 'message.user' OR (new.type = 'message.assistant' AND json_array_length(new.data, '$.toolCalls') = 0))
    AND length(trim(json_extract(new.data, '$.text'))) > 0
BEGIN
  INSERT INTO chat_docs (task_id, seq, role, text) VALUES (new.task_id, new.seq, CASE new.type WHEN 'message.user' THEN 'user' ELSE 'assistant' END, json_extract(new.data, '$.text'));
END;
-- Edit-and-retry truncates the log; the index follows.
CREATE TRIGGER events_chat_ad AFTER DELETE ON events WHEN old.type IN ('message.user','message.assistant')
BEGIN
  DELETE FROM chat_docs WHERE task_id = old.task_id AND seq = old.seq;
END;

-- migrate:down
DROP TRIGGER events_chat_ad;
DROP TRIGGER events_chat_ai;
DROP TABLE chat_fts;
DROP TABLE chat_docs;
DROP TABLE notes_fts;
DROP TABLE notes;
DROP INDEX tasks_wake;
ALTER TABLE tasks DROP COLUMN wake_id;
DROP TABLE wakes;
ALTER TABLE connections DROP COLUMN allow_host;
DROP INDEX projects_provider;
ALTER TABLE projects DROP COLUMN model;
ALTER TABLE projects DROP COLUMN provider_id;
ALTER TABLE devices DROP COLUMN push_tags;
ALTER TABLE devices DROP COLUMN push;
ALTER TABLE home DROP COLUMN vapid_public;
ALTER TABLE home DROP COLUMN vapid;
ALTER TABLE home DROP COLUMN time_zone;
ALTER TABLE home DROP COLUMN quiet_end;
ALTER TABLE home DROP COLUMN quiet_start;
