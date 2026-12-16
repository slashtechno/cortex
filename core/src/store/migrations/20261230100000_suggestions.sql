-- migrate:up
-- A note the agent saves loads only once the user keeps it; every note before this was approved, so it counts as kept.
ALTER TABLE notes ADD COLUMN kept_at INTEGER;
UPDATE notes SET kept_at = created_at;

-- A schedule's runs work in its own approval mode; until now they took the project's.
ALTER TABLE schedules ADD COLUMN mode TEXT NOT NULL DEFAULT 'strict' CHECK (mode IN ('strict','auto'));
UPDATE schedules SET mode = (SELECT p.mode FROM projects p WHERE p.id = schedules.project_id);

-- migrate:down
ALTER TABLE schedules DROP COLUMN mode;
ALTER TABLE notes DROP COLUMN kept_at;
