-- migrate:up
ALTER TABLE sessions DROP COLUMN allowed_tools;
ALTER TABLE jobs DROP COLUMN allowed_tools;

-- migrate:down
ALTER TABLE jobs ADD COLUMN allowed_tools TEXT;
ALTER TABLE sessions ADD COLUMN allowed_tools TEXT;
