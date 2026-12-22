-- migrate:up
-- The user's own browser a task, or a schedule's runs, works in; null is Cortex's isolated one, also once that browser is removed.
ALTER TABLE tasks ADD COLUMN browser TEXT REFERENCES connections(id) ON DELETE SET NULL;
ALTER TABLE schedules ADD COLUMN browser TEXT REFERENCES connections(id) ON DELETE SET NULL;
CREATE INDEX tasks_browser ON tasks(browser);
CREATE INDEX schedules_browser ON schedules(browser);
-- migrate:down
DROP INDEX schedules_browser;
DROP INDEX tasks_browser;
ALTER TABLE schedules DROP COLUMN browser;
ALTER TABLE tasks DROP COLUMN browser;
