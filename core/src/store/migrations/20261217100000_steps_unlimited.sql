-- migrate:up
-- No step limit by default (0); a home still on the old default of 50 moves to it.
ALTER TABLE home RENAME COLUMN max_steps TO max_steps_old;
ALTER TABLE home ADD COLUMN max_steps INTEGER NOT NULL DEFAULT 0;
UPDATE home SET max_steps = CASE WHEN max_steps_old = 50 THEN 0 ELSE max_steps_old END;
ALTER TABLE home DROP COLUMN max_steps_old;

-- migrate:down
