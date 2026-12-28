-- migrate:up
-- "Memory" is the one word for what later tasks load, down to the table.
ALTER TABLE home RENAME COLUMN note_tokens TO memory_tokens;

-- The index names its content table, so it is made again and filled from the rows.
DROP TRIGGER notes_ai;
DROP TRIGGER notes_ad;
DROP TRIGGER notes_au;
DROP TABLE notes_fts;
DROP INDEX notes_project;
DROP INDEX notes_source;
ALTER TABLE notes RENAME TO memories;
CREATE INDEX memories_project ON memories(project_id);
CREATE INDEX memories_source ON memories(source_task_id);
CREATE VIRTUAL TABLE memories_fts USING fts5(text, content='memories', content_rowid='n', tokenize='porter unicode61');
CREATE TRIGGER memories_ai AFTER INSERT ON memories BEGIN INSERT INTO memories_fts(rowid, text) VALUES (new.n, new.text); END;
CREATE TRIGGER memories_ad AFTER DELETE ON memories BEGIN INSERT INTO memories_fts(memories_fts, rowid, text) VALUES ('delete', old.n, old.text); END;
CREATE TRIGGER memories_au AFTER UPDATE OF text ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, text) VALUES ('delete', old.n, old.text);
  INSERT INTO memories_fts(rowid, text) VALUES (new.n, new.text);
END;
INSERT INTO memories_fts(memories_fts) VALUES ('rebuild');

-- Matched with what surrounds it, so a connection's own tool that ends in search_notes keeps its name.
UPDATE events SET data = replace(replace(replace(data, '"search_notes"', '"search_memories"'), 'use search_notes.', 'use search_memories.'), 'with search_notes.', 'with search_memories.') WHERE type IN ('context.set', 'context.updated', 'message.assistant') AND data LIKE '%search_notes%';
UPDATE events SET data = json_remove(json_set(data, '$.memories', json_extract(data, '$.notes')), '$.notes') WHERE type IN ('context.set', 'context.updated') AND json_type(data, '$.notes') IS NOT NULL;
UPDATE events SET data = json_remove(json_set(data, '$.memoriesMore', json_extract(data, '$.notesMore')), '$.notesMore') WHERE type IN ('context.set', 'context.updated') AND json_type(data, '$.notesMore') IS NOT NULL;
UPDATE actions SET tool = 'search_memories' WHERE tool = 'search_notes';
-- A pattern that already covers the new name, such as search_*, stays.
UPDATE rules SET tool = 'search_memories' WHERE tool LIKE 'search%' AND 'search_notes' GLOB tool AND NOT 'search_memories' GLOB tool;

-- migrate:down
ALTER TABLE home RENAME COLUMN memory_tokens TO note_tokens;
DROP TRIGGER memories_ai;
DROP TRIGGER memories_ad;
DROP TRIGGER memories_au;
DROP TABLE memories_fts;
DROP INDEX memories_project;
DROP INDEX memories_source;
ALTER TABLE memories RENAME TO notes;
CREATE INDEX notes_project ON notes(project_id);
CREATE INDEX notes_source ON notes(source_task_id);
CREATE VIRTUAL TABLE notes_fts USING fts5(text, content='notes', content_rowid='n', tokenize='porter unicode61');
CREATE TRIGGER notes_ai AFTER INSERT ON notes BEGIN INSERT INTO notes_fts(rowid, text) VALUES (new.n, new.text); END;
CREATE TRIGGER notes_ad AFTER DELETE ON notes BEGIN INSERT INTO notes_fts(notes_fts, rowid, text) VALUES ('delete', old.n, old.text); END;
CREATE TRIGGER notes_au AFTER UPDATE OF text ON notes BEGIN
  INSERT INTO notes_fts(notes_fts, rowid, text) VALUES ('delete', old.n, old.text);
  INSERT INTO notes_fts(rowid, text) VALUES (new.n, new.text);
END;
INSERT INTO notes_fts(notes_fts) VALUES ('rebuild');

UPDATE events SET data = replace(replace(replace(data, '"search_memories"', '"search_notes"'), 'use search_memories.', 'use search_notes.'), 'with search_memories.', 'with search_notes.') WHERE type IN ('context.set', 'context.updated', 'message.assistant') AND data LIKE '%search_memories%';
UPDATE events SET data = json_remove(json_set(data, '$.notes', json_extract(data, '$.memories')), '$.memories') WHERE type IN ('context.set', 'context.updated') AND json_type(data, '$.memories') IS NOT NULL;
UPDATE events SET data = json_remove(json_set(data, '$.notesMore', json_extract(data, '$.memoriesMore')), '$.memoriesMore') WHERE type IN ('context.set', 'context.updated') AND json_type(data, '$.memoriesMore') IS NOT NULL;
UPDATE actions SET tool = 'search_notes' WHERE tool = 'search_memories';
UPDATE rules SET tool = 'search_notes' WHERE tool = 'search_memories';
