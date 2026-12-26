-- migrate:up
-- The database opens for one process at a time, so a run needs no owner; a job's end and its notice are written together.
ALTER TABLE runs DROP COLUMN owner;
ALTER TABLE jobs DROP COLUMN notified;

-- migrate:down
ALTER TABLE runs ADD COLUMN owner TEXT;
ALTER TABLE jobs ADD COLUMN notified INTEGER NOT NULL DEFAULT 1;
