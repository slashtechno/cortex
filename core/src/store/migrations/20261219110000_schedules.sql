-- migrate:up

-- Wakes are schedules; a schedule's time setting is its timing.
ALTER TABLE wakes RENAME TO schedules;
ALTER TABLE schedules RENAME COLUMN schedule TO timing;
DROP INDEX wakes_due;
DROP INDEX wakes_project;
DROP INDEX wakes_origin;
DROP INDEX wakes_target;
CREATE INDEX schedules_due ON schedules(enabled, next_at);
CREATE INDEX schedules_project ON schedules(project_id);
CREATE INDEX schedules_origin ON schedules(origin_task_id);
CREATE INDEX schedules_target ON schedules(target_task_id);

DROP INDEX tasks_wake;
ALTER TABLE tasks RENAME COLUMN wake_id TO schedule_id;
CREATE INDEX tasks_schedule ON tasks(schedule_id);

-- A CHECK cannot be altered, so each column is replaced.
ALTER TABLE tasks ADD COLUMN kind_new TEXT NOT NULL DEFAULT 'chat' CHECK (kind_new IN ('chat','home','child','scheduled'));
UPDATE tasks SET kind_new = CASE kind WHEN 'routine_run' THEN 'scheduled' ELSE kind END;
ALTER TABLE tasks DROP COLUMN kind;
ALTER TABLE tasks RENAME COLUMN kind_new TO kind;

ALTER TABLE runs ADD COLUMN trigger_new TEXT NOT NULL DEFAULT 'message' CHECK (trigger_new IN ('message','schedule','job','child','action','resume'));
UPDATE runs SET trigger_new = CASE trigger WHEN 'wake' THEN 'schedule' ELSE trigger END;
ALTER TABLE runs DROP COLUMN trigger;
ALTER TABLE runs RENAME COLUMN trigger_new TO trigger;

-- The log keeps the new names, so the one reducer reads old and new tasks alike.
UPDATE events SET data = json_set(data, '$.source', 'schedule') WHERE type = 'notice' AND json_extract(data, '$.source') = 'wake';
UPDATE events SET data = json_remove(json_set(data, '$.schedule', json(json_extract(data, '$.wake'))), '$.wake') WHERE type = 'notice' AND json_type(data, '$.wake') IS NOT NULL;
UPDATE events SET data = json_remove(json_set(data, '$.scheduleId', json_extract(data, '$.wakeId')), '$.wakeId') WHERE type = 'post' AND json_type(data, '$.wakeId') IS NOT NULL;
UPDATE events SET data = json_set(data, '$.trigger', 'schedule') WHERE type = 'run.started' AND json_extract(data, '$.trigger') = 'wake';
UPDATE events SET data = replace(data, '"tool":"wake"', '"tool":"schedule"') WHERE data LIKE '%"tool":"wake"%';
UPDATE actions SET tool = 'schedule' WHERE tool = 'wake';
UPDATE rules SET tool = 'schedule' WHERE tool = 'wake';

-- migrate:down
