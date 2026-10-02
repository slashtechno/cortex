-- migrate:up

-- Hosts the skill author declares in REQUIRES.hosts, recorded at approval and shown on the review card (not enforced).
ALTER TABLE skills ADD COLUMN hosts TEXT NOT NULL DEFAULT '[]';

-- migrate:down
ALTER TABLE skills DROP COLUMN hosts;
