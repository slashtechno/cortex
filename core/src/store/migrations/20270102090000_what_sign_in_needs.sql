-- migrate:up
-- An MCP server that refuses wants one of three things, and the row says which.
ALTER TABLE connections ADD COLUMN state TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new','ready','needs_auth','needs_client','needs_header','error'));
UPDATE connections SET state = status;
UPDATE connections SET state = 'needs_client', error = NULL WHERE status = 'needs_auth' AND error LIKE 'This server does not register apps itself.%';
UPDATE connections SET state = 'needs_header', error = NULL WHERE status = 'needs_auth' AND (error = 'Add its headers again.' OR error LIKE 'This server offers no sign-in.%');
ALTER TABLE connections DROP COLUMN status;
ALTER TABLE connections RENAME COLUMN state TO status;
-- migrate:down
ALTER TABLE connections ADD COLUMN state TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new','ready','needs_auth','error'));
UPDATE connections SET state = CASE WHEN status IN ('needs_client','needs_header') THEN 'needs_auth' ELSE status END;
ALTER TABLE connections DROP COLUMN status;
ALTER TABLE connections RENAME COLUMN state TO status;
