-- migrate:up

-- Companion to jobs.provider/jobs.model: a job pinned to a specific provider/model previously
-- always used whatever Settings -> default model's reasoning_effort currently was, regardless of
-- whether that value even made sense for the job's own pinned model (see scheduler/tick.ts). This
-- column lets reasoning effort be pinned alongside provider/model instead of always floating.
ALTER TABLE jobs ADD COLUMN reasoning_effort TEXT;

-- migrate:down
ALTER TABLE jobs DROP COLUMN reasoning_effort;
