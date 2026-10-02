-- migrate:up

-- Serves per-type scans such as the secret.used list on the Vault page.
CREATE INDEX IF NOT EXISTS idx_events_type ON events(type, ts);

-- migrate:down
DROP INDEX IF EXISTS idx_events_type;
