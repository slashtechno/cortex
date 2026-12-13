-- migrate:up

-- Plain reads were recorded as decided by the mode; they now have their own `read`, which the log shows as nothing to note.
UPDATE events SET data = json_set(data, '$.by', 'read')
WHERE type = 'tool.gated' AND json_extract(data, '$.by') = 'mode' AND json_extract(data, '$.reason') = 'Reads run without asking.';

-- migrate:down

UPDATE events SET data = json_set(data, '$.by', 'mode')
WHERE type = 'tool.gated' AND json_extract(data, '$.by') = 'read' AND json_extract(data, '$.reason') = 'Reads run without asking.';
