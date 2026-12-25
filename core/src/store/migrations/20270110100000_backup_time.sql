-- migrate:up
-- The newest backup file says when the last one was made.
ALTER TABLE home DROP COLUMN last_backup_at;

-- migrate:down
ALTER TABLE home ADD COLUMN last_backup_at INTEGER;
