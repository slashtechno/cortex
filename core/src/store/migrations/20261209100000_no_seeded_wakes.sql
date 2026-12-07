-- migrate:up

-- Watching starts empty; the two example routines go unless someone switched one on or it ran.
DELETE FROM wakes WHERE id IN ('w_brief', 'w_sweep') AND enabled = 0 AND last_at IS NULL;

-- migrate:down
