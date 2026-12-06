-- migrate:up

-- Every stored secret is one a command may name. A secret whose switch was off is deleted, never switched on.
DELETE FROM secret_uses WHERE secret_id IN (SELECT id FROM secrets WHERE shell = 0);
DELETE FROM secrets WHERE shell = 0;
ALTER TABLE secrets DROP COLUMN shell;

-- migrate:down
ALTER TABLE secrets ADD COLUMN shell INTEGER NOT NULL DEFAULT 1;
