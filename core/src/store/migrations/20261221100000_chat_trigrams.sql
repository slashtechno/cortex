-- migrate:up
-- Chat search by substring and near spelling: trigrams of the same documents chat_fts holds, kept by the same kind of triggers.
CREATE VIRTUAL TABLE chat_tri USING fts5(text, content='chat_docs', content_rowid='id', tokenize='trigram');
CREATE TRIGGER chat_docs_tri_ai AFTER INSERT ON chat_docs BEGIN INSERT INTO chat_tri(rowid, text) VALUES (new.id, new.text); END;
CREATE TRIGGER chat_docs_tri_ad AFTER DELETE ON chat_docs BEGIN INSERT INTO chat_tri(chat_tri, rowid, text) VALUES ('delete', old.id, old.text); END;
INSERT INTO chat_tri(chat_tri) VALUES ('rebuild');

-- migrate:down
DROP TRIGGER chat_docs_tri_ad;
DROP TRIGGER chat_docs_tri_ai;
DROP TABLE chat_tri;
