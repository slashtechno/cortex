-- migrate:up

-- One declared list. An approved skill keeps every secret it could read before: the optional ones join the rest.
UPDATE skills SET required_secrets = (
  SELECT json_group_array(value) FROM (
    SELECT value FROM json_each(skills.required_secrets)
    UNION
    SELECT value FROM json_each(skills.optional_secrets)
  )
);
ALTER TABLE skills DROP COLUMN optional_secrets;
ALTER TABLE skills RENAME COLUMN required_secrets TO secrets;

-- migrate:down
ALTER TABLE skills RENAME COLUMN secrets TO required_secrets;
ALTER TABLE skills ADD COLUMN optional_secrets TEXT NOT NULL DEFAULT '[]';
