-- migrate:up

-- What a connection is limited to, as JSON; for mail, `mailboxes` is the folders it may read and change.
ALTER TABLE connections ADD COLUMN config TEXT;

-- migrate:down
ALTER TABLE connections DROP COLUMN config;
