-- migrate:up

-- Pins reasoning effort alongside jobs.provider/jobs.model.
ALTER TABLE jobs ADD COLUMN reasoning_effort TEXT;

-- migrate:down
ALTER TABLE jobs DROP COLUMN reasoning_effort;
