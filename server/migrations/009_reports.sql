-- What the agent of a session last said about itself: its commands, the efforts it offers, how full its context is.
-- One row for each, as JSON. See Reports in engines/engine.ts.
CREATE TABLE reports (
    session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    value      TEXT NOT NULL,
    PRIMARY KEY (session_id, name)
) STRICT;
INSERT INTO reports SELECT session_id, 'commands', list FROM commands;
DROP TABLE commands;

-- How hard the model thinks, in the agent's own word. NULL for its usual.
ALTER TABLE sessions ADD COLUMN effort TEXT;

-- An agent can also ask questions now, which wait as approvals do.
DROP INDEX waiting_approvals;
CREATE INDEX waiting_items ON items (session_id)
    WHERE type IN ('approval', 'question') AND data ->> 'answer' = 'waiting';
