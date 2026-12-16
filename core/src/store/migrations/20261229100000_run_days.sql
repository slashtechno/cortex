-- migrate:up
ALTER TABLE home ADD COLUMN run_days INTEGER NOT NULL DEFAULT 30;

-- migrate:down
ALTER TABLE home DROP COLUMN run_days;
