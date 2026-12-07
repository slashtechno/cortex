-- migrate:up
ALTER TABLE home ADD COLUMN scan_files INTEGER NOT NULL DEFAULT 10000;

-- migrate:down
ALTER TABLE home DROP COLUMN scan_files;
