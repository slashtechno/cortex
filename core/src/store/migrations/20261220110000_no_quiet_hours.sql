-- migrate:up
-- Quiet hours are left to the phone's own Focus modes.
ALTER TABLE home DROP COLUMN quiet_start;
ALTER TABLE home DROP COLUMN quiet_end;
ALTER TABLE home DROP COLUMN quiet_held_since;

-- migrate:down
ALTER TABLE home ADD COLUMN quiet_start TEXT;
ALTER TABLE home ADD COLUMN quiet_end TEXT;
ALTER TABLE home ADD COLUMN quiet_held_since INTEGER;
