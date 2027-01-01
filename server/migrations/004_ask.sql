-- "strict" is now called "ask", as on the page. SQLite cannot change a CHECK, so the column is replaced.
ALTER TABLE sessions ADD COLUMN asks TEXT NOT NULL DEFAULT 'auto' CHECK (asks IN ('auto', 'ask'));
UPDATE sessions SET asks = 'ask' WHERE mode = 'strict';
ALTER TABLE sessions DROP COLUMN mode;
ALTER TABLE sessions RENAME COLUMN asks TO mode;

-- What new sessions start with: in Settings, for a box and for a schedule.
UPDATE settings SET value = json_set(value, '$.mode', 'ask') WHERE name = 'defaults' AND value ->> '$.mode' = 'strict';
UPDATE boxes SET choices = json_set(choices, '$.start.mode', 'ask') WHERE choices ->> '$.start.mode' = 'strict';
UPDATE schedules SET start = json_set(start, '$.mode', 'ask') WHERE start ->> '$.mode' = 'strict';
