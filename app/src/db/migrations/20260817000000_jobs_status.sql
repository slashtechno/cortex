-- migrate:up

-- Replaces jobs.enabled with a status enum mirroring skills' proposed/approved/
-- deactivated lifecycle: a job proposed by the agent (propose_scheduled_task)
-- sits inert until a human approves it on the Schedule page — it can't fire,
-- and can't be triggered on demand, until then. A human filling the Schedule
-- page's own creation form IS the approval, so those still land 'approved'
-- directly, same as today's zero-friction creation.
ALTER TABLE jobs ADD COLUMN status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('proposed','approved','deactivated'));
UPDATE jobs SET status = CASE WHEN enabled = 1 THEN 'approved' ELSE 'deactivated' END;
ALTER TABLE jobs DROP COLUMN enabled;

-- migrate:down
