-- migrate:up
-- An MCP server that refuses is not connected; what it wants is a sentence, not a state.
UPDATE connections SET error = COALESCE(error, 'This server needs the client ID of an OAuth app you make there.') WHERE status = 'needs_client';
UPDATE connections SET error = COALESCE(error, 'This server has no sign-in. Add the header it expects, usually Authorization.') WHERE status = 'needs_header';
UPDATE connections SET status = 'needs_auth' WHERE status IN ('needs_client', 'needs_header');
-- migrate:down
SELECT 1;
