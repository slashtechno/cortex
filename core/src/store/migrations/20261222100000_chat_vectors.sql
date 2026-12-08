-- migrate:up
-- Chat search by meaning: one unit vector per chat document from the search model, named by provider and model.
CREATE TABLE chat_vectors (
  doc_id INTEGER PRIMARY KEY NOT NULL REFERENCES chat_docs(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  vec BLOB NOT NULL
);
ALTER TABLE home ADD COLUMN search_provider_id TEXT REFERENCES providers(id) ON DELETE SET NULL;
ALTER TABLE home ADD COLUMN search_model TEXT;

-- migrate:down
ALTER TABLE home DROP COLUMN search_model;
ALTER TABLE home DROP COLUMN search_provider_id;
DROP TABLE chat_vectors;
