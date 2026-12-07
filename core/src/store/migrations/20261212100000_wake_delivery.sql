-- migrate:up

-- Where a wake's result goes is derived from the row: its task, a new task per run, or a post on Home.
ALTER TABLE wakes DROP COLUMN target;

-- migrate:down
ALTER TABLE wakes ADD COLUMN target TEXT NOT NULL DEFAULT 'new_task';
