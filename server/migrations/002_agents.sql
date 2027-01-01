-- For an account of the kind "agent": what installs, starts and signs in to a program of the user's choice, in a box.
ALTER TABLE accounts ADD COLUMN install TEXT NOT NULL DEFAULT '';
ALTER TABLE accounts ADD COLUMN command TEXT NOT NULL DEFAULT '';
ALTER TABLE accounts ADD COLUMN sign_in TEXT NOT NULL DEFAULT '';

-- One of the modes such an agent offers, or null for its usual one.
ALTER TABLE sessions ADD COLUMN agent_mode TEXT;
