-- migrate:up

-- Limits the user can run into, moved from constants to Settings, Limits; recommended values live in RECOMMENDED_LIMITS.
ALTER TABLE home ADD COLUMN upload_mb INTEGER NOT NULL DEFAULT 2048;
ALTER TABLE home ADD COLUMN attachments INTEGER NOT NULL DEFAULT 50;
ALTER TABLE home ADD COLUMN every_minutes INTEGER NOT NULL DEFAULT 5;
ALTER TABLE home ADD COLUMN calendar_mb INTEGER NOT NULL DEFAULT 20;
ALTER TABLE home ADD COLUMN browser_idle_minutes INTEGER NOT NULL DEFAULT 30;
ALTER TABLE home ADD COLUMN notice_seconds INTEGER NOT NULL DEFAULT 120;
ALTER TABLE home ADD COLUMN compact_minutes INTEGER NOT NULL DEFAULT 20;

-- migrate:down

ALTER TABLE home DROP COLUMN upload_mb;
ALTER TABLE home DROP COLUMN attachments;
ALTER TABLE home DROP COLUMN every_minutes;
ALTER TABLE home DROP COLUMN calendar_mb;
ALTER TABLE home DROP COLUMN browser_idle_minutes;
ALTER TABLE home DROP COLUMN notice_seconds;
ALTER TABLE home DROP COLUMN compact_minutes;
