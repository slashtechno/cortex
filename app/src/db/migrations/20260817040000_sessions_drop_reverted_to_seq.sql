-- migrate:up

ALTER TABLE sessions DROP COLUMN reverted_to_seq;

-- migrate:down
