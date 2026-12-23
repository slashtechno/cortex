-- migrate:up
-- What web search goes through: 'exa', 'none', or the id of an Ollama Cloud provider, whose key it uses.
ALTER TABLE home ADD COLUMN web_search TEXT NOT NULL DEFAULT 'exa';

-- migrate:down
ALTER TABLE home DROP COLUMN web_search;
