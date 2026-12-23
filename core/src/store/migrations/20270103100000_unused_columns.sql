-- migrate:up
-- Nothing has read or written these for several versions.
ALTER TABLE home DROP COLUMN app_pattern;
ALTER TABLE jobs DROP COLUMN ui_cursor;
ALTER TABLE actions DROP COLUMN expires_at;

-- migrate:down
ALTER TABLE home ADD COLUMN app_pattern TEXT;
ALTER TABLE jobs ADD COLUMN ui_cursor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE actions ADD COLUMN expires_at INTEGER;
