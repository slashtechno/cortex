-- migrate:up

-- An app's own HTTPS port on the Tailscale apps sidecar, kept for the app's life; 10001 up, past Funnel's ports.
ALTER TABLE jobs ADD COLUMN ts_port INTEGER;
CREATE UNIQUE INDEX jobs_ts_port ON jobs(ts_port) WHERE ts_port IS NOT NULL;
UPDATE jobs SET ts_port = 10000 + (SELECT COUNT(*) FROM jobs j WHERE j.keep = 1 AND j.rowid <= jobs.rowid) WHERE keep = 1;

-- migrate:down
DROP INDEX jobs_ts_port;
ALTER TABLE jobs DROP COLUMN ts_port;
