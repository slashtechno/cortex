-- migrate:up
-- The <slug> in mcp__<slug>__<tool>, which rules and schedules store. It never changes, so `name` can be any words the user likes.
ALTER TABLE connections ADD COLUMN slug TEXT NOT NULL DEFAULT '';
UPDATE connections SET slug = name;
CREATE UNIQUE INDEX connections_slug ON connections(slug);

-- migrate:down
UPDATE connections SET name = slug;
DROP INDEX connections_slug;
ALTER TABLE connections DROP COLUMN slug;
