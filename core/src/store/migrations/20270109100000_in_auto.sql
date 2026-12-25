-- migrate:up
-- What Auto does with a connection's tool, said once instead of worked out from MCP's hints and mail's tool names. Mail and calendar list theirs again at start.
ALTER TABLE connection_tools ADD COLUMN in_auto TEXT NOT NULL DEFAULT 'ask' CHECK (in_auto IN ('run', 'review', 'ask'));
UPDATE connection_tools SET in_auto = CASE WHEN read_only THEN 'run' WHEN destructive OR open_world THEN 'ask' ELSE 'review' END;
-- Allow rules did not cover sending mail until now: where one exists, sending stays at Ask until the user changes it. They now cover forget and schedule_edit too, which is left so:
-- an ask rule would also stop a task changing its own follow-up.
UPDATE connection_tools SET policy = 'ask' WHERE name = 'send' AND policy IS NULL
  AND connection_id IN (SELECT id FROM connections WHERE url LIKE 'imap%')
  AND EXISTS (SELECT 1 FROM rules WHERE verdict = 'allow' AND tool <> 'bash');
ALTER TABLE connection_tools DROP COLUMN destructive;
ALTER TABLE connection_tools DROP COLUMN open_world;

-- migrate:down
ALTER TABLE connection_tools ADD COLUMN destructive INTEGER NOT NULL DEFAULT 1;
ALTER TABLE connection_tools ADD COLUMN open_world INTEGER NOT NULL DEFAULT 1;
UPDATE connection_tools SET destructive = in_auto = 'ask', open_world = in_auto = 'ask';
ALTER TABLE connection_tools DROP COLUMN in_auto;
