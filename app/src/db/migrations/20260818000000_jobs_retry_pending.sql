-- migrate:up

-- Set by scheduler/tick.ts's rescheduleSooner when a recurring job's next_run_at gets pulled in
-- after a retryable failure, so the Schedule page can say *why* next_run_at looks earlier than
-- the job's own cron would predict, instead of just showing a number that looks wrong. Cleared
-- whenever next_run_at gets recomputed from the cron itself (markRun, approveJob, reactivateJob,
-- cron edits) — those all represent the retry attempt having actually been consumed.
ALTER TABLE jobs ADD COLUMN retry_pending INTEGER NOT NULL DEFAULT 0;

-- migrate:down
