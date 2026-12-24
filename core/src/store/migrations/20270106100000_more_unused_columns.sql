-- migrate:up
-- Written and never read.
ALTER TABLE runs DROP COLUMN tokens_in;
ALTER TABLE runs DROP COLUMN tokens_out;
ALTER TABLE jobs DROP COLUMN log_path;
ALTER TABLE devices DROP COLUMN seen_at;

-- migrate:down
ALTER TABLE runs ADD COLUMN tokens_in INTEGER NOT NULL DEFAULT 0;
ALTER TABLE runs ADD COLUMN tokens_out INTEGER NOT NULL DEFAULT 0;
ALTER TABLE jobs ADD COLUMN log_path TEXT NOT NULL DEFAULT '';
ALTER TABLE devices ADD COLUMN seen_at INTEGER NOT NULL DEFAULT 0;
