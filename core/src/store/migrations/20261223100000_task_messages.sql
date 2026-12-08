-- migrate:up

-- A message from another task starts a run; a CHECK cannot be altered, so the column is replaced.
ALTER TABLE runs ADD COLUMN trigger_new TEXT NOT NULL DEFAULT 'message' CHECK (trigger_new IN ('message','schedule','job','child','task','action','resume'));
UPDATE runs SET trigger_new = trigger;
ALTER TABLE runs DROP COLUMN trigger;
ALTER TABLE runs RENAME COLUMN trigger_new TO trigger;

-- search_chats and read_chat are search_tasks and read_task, also in tool lists already frozen.
UPDATE events SET data = replace(replace(data, 'search_chats', 'search_tasks'), 'read_chat', 'read_task') WHERE type IN ('context.set', 'message.assistant') AND (data LIKE '%search_chats%' OR data LIKE '%read_chat%');
UPDATE actions SET tool = 'search_tasks' WHERE tool = 'search_chats';
UPDATE actions SET tool = 'read_task' WHERE tool = 'read_chat';
UPDATE rules SET tool = 'search_tasks' WHERE tool = 'search_chats';
UPDATE rules SET tool = 'read_task' WHERE tool = 'read_chat';

-- migrate:down
