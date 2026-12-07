-- migrate:up

-- Apps on Tailscale share one sidecar port and are told apart by their sslip.io name. The index names ts_port, so it goes first.
DROP INDEX jobs_ts_port;
ALTER TABLE jobs DROP COLUMN ts_port;

-- migrate:down
ALTER TABLE jobs ADD COLUMN ts_port INTEGER;
CREATE UNIQUE INDEX jobs_ts_port ON jobs(ts_port) WHERE ts_port IS NOT NULL;
