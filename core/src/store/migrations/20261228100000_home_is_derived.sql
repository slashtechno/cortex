-- migrate:up transaction:false

-- Foreign keys are off in dbmate's connection and the pragma is ignored inside a transaction, so this migration opens its own after turning them on.
PRAGMA foreign_keys = ON;
BEGIN;

-- Home is derived from tasks, so the task that held its feed goes, with its posts and everything else that cascades from it.
-- A schedule set to continue the feed task would cascade away with it, so it runs in tasks of its own instead.
UPDATE schedules SET target_task_id = NULL WHERE target_task_id IN (SELECT id FROM tasks WHERE kind = 'home');
DELETE FROM tasks WHERE kind = 'home';

-- A CHECK cannot be altered, so the column is replaced.
ALTER TABLE tasks ADD COLUMN kind_new TEXT NOT NULL DEFAULT 'chat' CHECK (kind_new IN ('chat','child','scheduled'));
UPDATE tasks SET kind_new = kind;
ALTER TABLE tasks DROP COLUMN kind;
ALTER TABLE tasks RENAME COLUMN kind_new TO kind;

-- Only a one-off continues the task that set it; a repeat runs in a task of its own each time.
UPDATE schedules SET target_task_id = NULL WHERE target_task_id IS NOT NULL AND json_extract(timing, '$.kind') != 'once';

COMMIT;
-- Later migrations in the same run expect them off again, as dbmate left them.
PRAGMA foreign_keys = OFF;

-- migrate:down
