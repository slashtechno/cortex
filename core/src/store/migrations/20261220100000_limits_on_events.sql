-- migrate:up
-- Staged actions wait for Apply or Discard, finished jobs leave with their task, and a watch reads every new item.
ALTER TABLE home DROP COLUMN jobs_per_task;
ALTER TABLE home DROP COLUMN job_minutes;
ALTER TABLE home DROP COLUMN job_log_mb;
ALTER TABLE home DROP COLUMN watch_items;
ALTER TABLE home DROP COLUMN stage_hours;
ALTER TABLE home DROP COLUMN job_days;
UPDATE actions SET expires_at = NULL WHERE waits = 'stage' AND state = 'pending';
UPDATE jobs SET expires_at = NULL WHERE keep = 0;

-- migrate:down
ALTER TABLE home ADD COLUMN jobs_per_task INTEGER NOT NULL DEFAULT 10;
ALTER TABLE home ADD COLUMN job_minutes INTEGER NOT NULL DEFAULT 30;
ALTER TABLE home ADD COLUMN job_log_mb INTEGER NOT NULL DEFAULT 50;
ALTER TABLE home ADD COLUMN watch_items INTEGER NOT NULL DEFAULT 10;
ALTER TABLE home ADD COLUMN stage_hours INTEGER NOT NULL DEFAULT 24;
ALTER TABLE home ADD COLUMN job_days INTEGER NOT NULL DEFAULT 7;
