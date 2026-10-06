-- migrate:up

-- Heartbeat runs in a row that ended in ERROR; a finished run resets it. At the limit the heartbeat is turned off.
ALTER TABLE sessions ADD COLUMN heartbeat_failures INTEGER NOT NULL DEFAULT 0;

-- migrate:down
ALTER TABLE sessions DROP COLUMN heartbeat_failures;
