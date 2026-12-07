-- migrate:up
-- A follow-up is in the project of the task it runs in.
UPDATE wakes SET project_id = (SELECT project_id FROM tasks WHERE tasks.id = wakes.target_task_id) WHERE target_task_id IS NOT NULL;

-- migrate:down
