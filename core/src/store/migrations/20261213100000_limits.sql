-- migrate:up

-- Limits for runs, context, memory, watches, staging and storage; recommended values live in core's settings module.
ALTER TABLE home ADD COLUMN max_steps INTEGER NOT NULL DEFAULT 50;
ALTER TABLE home ADD COLUMN command_seconds INTEGER NOT NULL DEFAULT 120;
ALTER TABLE home ADD COLUMN reviewer_seconds INTEGER NOT NULL DEFAULT 20;
ALTER TABLE home ADD COLUMN compact_at INTEGER NOT NULL DEFAULT 80;
ALTER TABLE home ADD COLUMN result_share INTEGER NOT NULL DEFAULT 25;
ALTER TABLE home ADD COLUMN result_chars INTEGER NOT NULL DEFAULT 60000;
ALTER TABLE home ADD COLUMN hosted_window INTEGER NOT NULL DEFAULT 128000;
ALTER TABLE home ADD COLUMN memory_tokens INTEGER NOT NULL DEFAULT 1500;
ALTER TABLE home ADD COLUMN watch_items INTEGER NOT NULL DEFAULT 10;
ALTER TABLE home ADD COLUMN stage_hours INTEGER NOT NULL DEFAULT 24;
ALTER TABLE home ADD COLUMN job_days INTEGER NOT NULL DEFAULT 7;
ALTER TABLE home ADD COLUMN backups_kept INTEGER NOT NULL DEFAULT 7;

-- migrate:down
ALTER TABLE home DROP COLUMN backups_kept;
ALTER TABLE home DROP COLUMN job_days;
ALTER TABLE home DROP COLUMN stage_hours;
ALTER TABLE home DROP COLUMN watch_items;
ALTER TABLE home DROP COLUMN memory_tokens;
ALTER TABLE home DROP COLUMN hosted_window;
ALTER TABLE home DROP COLUMN result_chars;
ALTER TABLE home DROP COLUMN result_share;
ALTER TABLE home DROP COLUMN compact_at;
ALTER TABLE home DROP COLUMN reviewer_seconds;
ALTER TABLE home DROP COLUMN command_seconds;
ALTER TABLE home DROP COLUMN max_steps;
