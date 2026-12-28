-- migrate:up
-- The default project is Uncategorized to the user, the agent and the code, which know it by its id alone. The id and folder stay `home`: a rename never moves a project's files.
UPDATE projects SET name = 'Uncategorized' WHERE id = 'p_home';
DROP INDEX projects_one_home;
ALTER TABLE projects DROP COLUMN is_home;

-- migrate:down
ALTER TABLE projects ADD COLUMN is_home INTEGER NOT NULL DEFAULT 0;
UPDATE projects SET is_home = 1, name = 'Home' WHERE id = 'p_home';
CREATE UNIQUE INDEX projects_one_home ON projects(is_home) WHERE is_home = 1;
