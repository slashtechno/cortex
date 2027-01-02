-- Every agent but Claude Code is run in the same way, from what its account says.
ALTER TABLE accounts ADD COLUMN ask_mode TEXT NOT NULL DEFAULT '';  -- which of its own modes are Cortex's Ask and Auto
ALTER TABLE accounts ADD COLUMN auto_mode TEXT NOT NULL DEFAULT '';
ALTER TABLE accounts ADD COLUMN sign_out TEXT NOT NULL DEFAULT '';
-- The entry in accounts/kinds.ts that says how to run it. Only "Another agent" uses the commands saved here.
ALTER TABLE accounts ADD COLUMN service TEXT NOT NULL DEFAULT 'Another agent';
UPDATE accounts SET service = CASE
    WHEN kind = 'claude' THEN 'Claude'
    WHEN kind = 'anthropic' THEN 'Anthropic'
    WHEN kind = 'chatgpt' THEN 'ChatGPT'
    WHEN kind = 'agent' THEN 'Another agent'
    WHEN url = 'https://api.openai.com/v1' THEN 'OpenAI'
    WHEN url = 'https://openrouter.ai/api/v1' THEN 'OpenRouter'
    WHEN url = 'https://ollama.com/v1' THEN 'Ollama Cloud'
    ELSE 'Another server' END;
-- ChatGPT plans and API keys ran in fx before. Their next agent gets the chat as text.
UPDATE sessions SET agent_id = NULL, agent_point = NULL, agent_mode = NULL
WHERE account_id IN (SELECT id FROM accounts WHERE kind IN ('chatgpt', 'openai'));
UPDATE accounts SET kind = 'agent', offer = NULL WHERE kind = 'chatgpt';

-- An agent that cannot say what it still runs stays open for a while after its reply.
ALTER TABLE sessions ADD COLUMN open INTEGER NOT NULL DEFAULT 0;

-- Whose conversation agent_id is. With another account, the next agent gets the chat as text.
ALTER TABLE sessions ADD COLUMN agent_account TEXT;
UPDATE sessions SET agent_account = account_id WHERE agent_id IS NOT NULL;

-- For an agent that hears Cortex's instructions in a message: a hash of what it was last told.
ALTER TABLE sessions ADD COLUMN told TEXT;
-- What the agent of a session offers after a "/".
CREATE TABLE commands (
    session_id TEXT PRIMARY KEY REFERENCES sessions (id) ON DELETE CASCADE,
    list       TEXT NOT NULL -- JSON: names and descriptions
) STRICT;
