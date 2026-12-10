-- migrate:up

-- One tool result is capped by its share of the window alone.
ALTER TABLE home DROP COLUMN result_chars;

-- migrate:down

ALTER TABLE home ADD COLUMN result_chars INTEGER NOT NULL DEFAULT 60000;
