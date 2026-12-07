-- migrate:up

ALTER TABLE home DROP COLUMN dismissed_release;
ALTER TABLE home DROP COLUMN release_checked_at;
ALTER TABLE home DROP COLUMN latest_release;
ALTER TABLE home DROP COLUMN update_check;

-- migrate:down
ALTER TABLE home ADD COLUMN update_check INTEGER NOT NULL DEFAULT 1;
ALTER TABLE home ADD COLUMN latest_release TEXT;
ALTER TABLE home ADD COLUMN release_checked_at INTEGER;
ALTER TABLE home ADD COLUMN dismissed_release TEXT;
