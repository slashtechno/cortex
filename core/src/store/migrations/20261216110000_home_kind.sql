-- migrate:up

-- Home's feed task is kind 'home'. A CHECK cannot be altered, so the column is replaced.
ALTER TABLE tasks ADD COLUMN kind_new TEXT NOT NULL DEFAULT 'chat' CHECK (kind_new IN ('chat','home','child','routine_run'));
UPDATE tasks SET kind_new = CASE kind WHEN 'updates' THEN 'home' ELSE kind END;
ALTER TABLE tasks DROP COLUMN kind;
ALTER TABLE tasks RENAME COLUMN kind_new TO kind;
UPDATE tasks SET title = 'Home' WHERE kind = 'home';

-- migrate:down
ALTER TABLE tasks ADD COLUMN kind_old TEXT NOT NULL DEFAULT 'chat' CHECK (kind_old IN ('chat','updates','child','routine_run'));
UPDATE tasks SET kind_old = CASE kind WHEN 'home' THEN 'updates' ELSE kind END;
ALTER TABLE tasks DROP COLUMN kind;
ALTER TABLE tasks RENAME COLUMN kind_old TO kind;
UPDATE tasks SET title = 'Updates' WHERE kind = 'updates';
