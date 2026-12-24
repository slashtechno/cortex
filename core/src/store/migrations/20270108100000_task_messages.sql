-- migrate:up
-- How many messages between tasks may answer one another without the user; 0 is no limit.
ALTER TABLE home ADD COLUMN task_messages INTEGER NOT NULL DEFAULT 20;

-- migrate:down
ALTER TABLE home DROP COLUMN task_messages;
