-- migrate:up

-- Every stored secret is one a command may name; the per-secret switch goes.
ALTER TABLE secrets DROP COLUMN shell;

-- migrate:down
ALTER TABLE secrets ADD COLUMN shell INTEGER NOT NULL DEFAULT 0;
