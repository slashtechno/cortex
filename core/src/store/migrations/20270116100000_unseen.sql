-- migrate:up
-- The event a task's newest unseen result or failure is at; opening the task clears it.
ALTER TABLE tasks ADD COLUMN unseen_seq INTEGER;

-- A schedule's run in a task of its own is a task like any other. A CHECK cannot be altered, so the column is replaced.
ALTER TABLE tasks ADD COLUMN kind_new TEXT NOT NULL DEFAULT 'chat' CHECK (kind_new IN ('chat','child'));
UPDATE tasks SET kind_new = CASE kind WHEN 'child' THEN 'child' ELSE 'chat' END;
ALTER TABLE tasks DROP COLUMN kind;
ALTER TABLE tasks RENAME COLUMN kind_new TO kind;

ALTER TABLE home DROP COLUMN run_days;

-- migrate:down
ALTER TABLE home ADD COLUMN run_days INTEGER NOT NULL DEFAULT 30;
ALTER TABLE tasks ADD COLUMN kind_old TEXT NOT NULL DEFAULT 'chat' CHECK (kind_old IN ('chat','child','scheduled'));
UPDATE tasks SET kind_old = kind;
ALTER TABLE tasks DROP COLUMN kind;
ALTER TABLE tasks RENAME COLUMN kind_old TO kind;
ALTER TABLE tasks DROP COLUMN unseen_seq;
