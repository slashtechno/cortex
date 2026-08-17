-- migrate:up

-- Enforces what propose_job_update (tools/scheduleTask.ts) relies on: a job's name is how the
-- agent and the human both refer to "the same job" across proposals, so two jobs can't silently
-- share one. SQLite has no ALTER TABLE ADD CONSTRAINT; a unique index is the equivalent.
CREATE UNIQUE INDEX idx_jobs_name ON jobs(name);

-- migrate:down
