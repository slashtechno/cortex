-- migrate:up

ALTER TABLE sessions ADD COLUMN reverted_to_seq INTEGER;

-- migrate:down
