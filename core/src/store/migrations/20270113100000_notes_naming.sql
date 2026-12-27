-- migrate:up
-- "Note" is the one word for what tasks remember. memory_search is search_notes, also in tool lists already frozen.
ALTER TABLE home RENAME COLUMN memory_tokens TO note_tokens;
UPDATE events SET data = replace(data, 'memory_search', 'search_notes') WHERE type IN ('context.set', 'context.updated', 'message.assistant') AND data LIKE '%memory_search%';
UPDATE actions SET tool = 'search_notes' WHERE tool = 'memory_search';
UPDATE rules SET tool = 'search_notes' WHERE tool LIKE 'mem%' AND 'memory_search' GLOB tool;

-- migrate:down
ALTER TABLE home RENAME COLUMN note_tokens TO memory_tokens;
