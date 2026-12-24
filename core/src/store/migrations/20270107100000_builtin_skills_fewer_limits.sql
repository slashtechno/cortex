-- migrate:up
-- The built-in skills the user turned on or off, by name; one not here follows its default. app-design came as a suggestion before.
ALTER TABLE home ADD COLUMN builtin_skills TEXT NOT NULL DEFAULT '{}';
DELETE FROM skill_suggestions WHERE name = 'app-design' AND source_task_id IS NULL;
-- Limits that stopped legitimate work.
ALTER TABLE home DROP COLUMN job_runs_in_a_row;
ALTER TABLE home DROP COLUMN attachments;
ALTER TABLE home DROP COLUMN every_minutes;
ALTER TABLE home DROP COLUMN calendar_mb;

-- migrate:down
ALTER TABLE home ADD COLUMN calendar_mb INTEGER NOT NULL DEFAULT 20;
ALTER TABLE home ADD COLUMN every_minutes INTEGER NOT NULL DEFAULT 5;
ALTER TABLE home ADD COLUMN attachments INTEGER NOT NULL DEFAULT 50;
ALTER TABLE home ADD COLUMN job_runs_in_a_row INTEGER NOT NULL DEFAULT 5;
ALTER TABLE home DROP COLUMN builtin_skills;
