-- migrate:up

-- Notes are deleted, not archived. The index names archived_at, so it goes first.
DELETE FROM notes WHERE archived_at IS NOT NULL;
DROP INDEX notes_project;
ALTER TABLE notes DROP COLUMN archived_at;
CREATE INDEX notes_project ON notes(project_id);

-- migrate:down
DROP INDEX notes_project;
ALTER TABLE notes ADD COLUMN archived_at INTEGER;
CREATE INDEX notes_project ON notes(project_id, archived_at);
