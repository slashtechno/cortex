-- migrate:up
-- What a connection is, its address says; how an MCP server signs in, the server says. A sealed key cannot move to a named header here, so it is entered again.
UPDATE connections SET credentials = NULL, status = 'needs_auth', error = 'Add its headers again.' WHERE auth = 'token' AND url LIKE 'http%';
ALTER TABLE connections DROP COLUMN auth;
ALTER TABLE connections DROP COLUMN header;
ALTER TABLE home ADD COLUMN connection_minutes INTEGER NOT NULL DEFAULT 5;
-- migrate:down
ALTER TABLE home DROP COLUMN connection_minutes;
ALTER TABLE connections ADD COLUMN header TEXT;
ALTER TABLE connections ADD COLUMN auth TEXT NOT NULL DEFAULT 'oauth' CHECK (auth IN ('none','token','oauth'));
