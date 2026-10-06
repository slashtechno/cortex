-- migrate:up

-- A heartbeat is a job row aimed at an existing session: target_session_id names it, every_minutes
-- replaces the cron, and the firing path, failure count and on/off status are the job's.
-- Rows are removed with their session by sessions/lifecycle.ts.
ALTER TABLE jobs ADD COLUMN target_session_id TEXT;
ALTER TABLE jobs ADD COLUMN every_minutes INTEGER;
CREATE UNIQUE INDEX idx_jobs_target_session ON jobs(target_session_id) WHERE target_session_id IS NOT NULL;

INSERT INTO jobs (id, name, cron, goal, status, run_once, last_run_at, next_run_at, created_at, consecutive_failures, target_session_id, every_minutes)
SELECT
  lower(hex(randomblob(16))),
  'heartbeat:' || id,
  '',
  'Continue autonomously on whatever you were doing, or check in on anything you''re tracking.',
  CASE WHEN heartbeat_enabled = 1 THEN 'approved' ELSE 'deactivated' END,
  0,
  heartbeat_last_fired_at,
  CASE WHEN heartbeat_enabled = 1
    THEN strftime('%Y-%m-%dT%H:%M:%fZ', COALESCE(heartbeat_last_fired_at, 'now'), '+' || heartbeat_interval_minutes || ' minutes')
  END,
  updated_at,
  heartbeat_failures,
  id,
  heartbeat_interval_minutes
FROM sessions
WHERE heartbeat_enabled = 1 OR heartbeat_last_fired_at IS NOT NULL OR heartbeat_interval_minutes <> 30 OR heartbeat_failures > 0;

ALTER TABLE sessions DROP COLUMN heartbeat_enabled;
ALTER TABLE sessions DROP COLUMN heartbeat_interval_minutes;
ALTER TABLE sessions DROP COLUMN heartbeat_last_fired_at;
ALTER TABLE sessions DROP COLUMN heartbeat_failures;

-- migrate:down
ALTER TABLE sessions ADD COLUMN heartbeat_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN heartbeat_interval_minutes INTEGER NOT NULL DEFAULT 30;
ALTER TABLE sessions ADD COLUMN heartbeat_last_fired_at TEXT;
ALTER TABLE sessions ADD COLUMN heartbeat_failures INTEGER NOT NULL DEFAULT 0;

UPDATE sessions SET
  heartbeat_enabled = (SELECT j.status = 'approved' FROM jobs j WHERE j.target_session_id = sessions.id),
  heartbeat_interval_minutes = (SELECT j.every_minutes FROM jobs j WHERE j.target_session_id = sessions.id),
  heartbeat_last_fired_at = (SELECT j.last_run_at FROM jobs j WHERE j.target_session_id = sessions.id),
  heartbeat_failures = (SELECT j.consecutive_failures FROM jobs j WHERE j.target_session_id = sessions.id)
WHERE id IN (SELECT target_session_id FROM jobs WHERE target_session_id IS NOT NULL);

DELETE FROM jobs WHERE target_session_id IS NOT NULL;
DROP INDEX idx_jobs_target_session;
ALTER TABLE jobs DROP COLUMN every_minutes;
ALTER TABLE jobs DROP COLUMN target_session_id;
