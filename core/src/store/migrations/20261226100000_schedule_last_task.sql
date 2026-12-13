-- migrate:up

-- The task a schedule's latest fire started, cleared when that task is deleted.
ALTER TABLE schedules ADD COLUMN last_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL;

-- migrate:down

ALTER TABLE schedules DROP COLUMN last_task_id;
