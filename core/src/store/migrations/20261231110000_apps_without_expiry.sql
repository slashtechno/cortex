-- migrate:up
-- Apps run until stopped or deleted; one that ran out of time is simply stopped.
UPDATE jobs SET stop_reason = 'user' WHERE stop_reason = 'expired';
ALTER TABLE jobs DROP COLUMN expires_at;
ALTER TABLE home DROP COLUMN app_days;
-- migrate:down
ALTER TABLE home ADD COLUMN app_days INTEGER NOT NULL DEFAULT 7;
ALTER TABLE jobs ADD COLUMN expires_at INTEGER;
