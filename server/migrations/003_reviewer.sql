-- The model of the account that checks commands in Auto, for fx. Empty means the session's own.
ALTER TABLE accounts ADD COLUMN reviewer TEXT NOT NULL DEFAULT '';
