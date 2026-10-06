-- migrate:up

-- Runs in a row that ended in ERROR; a finished run resets it. Drives retry backoff and auto-deactivation.
ALTER TABLE jobs ADD COLUMN consecutive_failures INTEGER NOT NULL DEFAULT 0;

-- JSON array of tool names a run of this job may use; NULL means every tool.
ALTER TABLE jobs ADD COLUMN allowed_tools TEXT;

-- Copied from the job when a run starts. A run-once job deletes itself before its run begins and an
-- approval resumes a run later, so the limit has to live on the session.
ALTER TABLE sessions ADD COLUMN allowed_tools TEXT;

-- migrate:down
ALTER TABLE sessions DROP COLUMN allowed_tools;
ALTER TABLE jobs DROP COLUMN allowed_tools;
ALTER TABLE jobs DROP COLUMN consecutive_failures;
