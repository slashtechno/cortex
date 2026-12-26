-- migrate:up
-- Whether the latest listing had the tool: one it left out stays only for the user's Ask, Allow or Deny, which holds again once the tool is back.
ALTER TABLE connection_tools ADD COLUMN listed INTEGER NOT NULL DEFAULT 1;

-- migrate:down
DELETE FROM connection_tools WHERE NOT listed;
ALTER TABLE connection_tools DROP COLUMN listed;
