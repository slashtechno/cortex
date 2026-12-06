-- migrate:up

-- An app is a job with `keep`, a `name` (its hostname label) and a `port`; `restarts` counts restarts since it was marked.
ALTER TABLE jobs ADD COLUMN restarts INTEGER NOT NULL DEFAULT 0;
-- Names of the shell secrets the command was given, so a restarted app gets them again while they stay switched on.
ALTER TABLE jobs ADD COLUMN secrets TEXT NOT NULL DEFAULT '[]';
CREATE UNIQUE INDEX jobs_app_name ON jobs(name) WHERE name IS NOT NULL;

-- A browser's access to one app: the hash of its app-only cookie, bound to the host it was set on.
CREATE TABLE app_sessions (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  host TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX app_sessions_job ON app_sessions(job_id);

-- Apps: how long one runs before it is stopped, and the URL pattern behind the owner's own proxy or tunnel.
ALTER TABLE home ADD COLUMN app_days INTEGER NOT NULL DEFAULT 7;
ALTER TABLE home ADD COLUMN app_pattern TEXT;
-- The Tailscale sidecar's serve mode.
ALTER TABLE home ADD COLUMN tailscale_mode TEXT NOT NULL DEFAULT 'off' CHECK (tailscale_mode IN ('off','serve','funnel'));

-- Two-factor: the sealed TOTP secret (pending until `totp_on`), and hashes of unused recovery codes.
ALTER TABLE home ADD COLUMN totp_secret TEXT;
ALTER TABLE home ADD COLUMN totp_on INTEGER NOT NULL DEFAULT 0;
ALTER TABLE home ADD COLUMN recovery_codes TEXT NOT NULL DEFAULT '[]';

-- The release check, its last answer, and a release the banner was dismissed for.
ALTER TABLE home ADD COLUMN update_check INTEGER NOT NULL DEFAULT 1;
ALTER TABLE home ADD COLUMN latest_release TEXT;
ALTER TABLE home ADD COLUMN release_checked_at INTEGER;
ALTER TABLE home ADD COLUMN dismissed_release TEXT;

-- Backups and storage: the last nightly-or-manual backup, and the box volume use that warns.
ALTER TABLE home ADD COLUMN last_backup_at INTEGER;
ALTER TABLE home ADD COLUMN backup_error TEXT;
ALTER TABLE home ADD COLUMN volume_warn_pct INTEGER NOT NULL DEFAULT 80;

-- The image version that last opened this database, for the snapshot before a migration and the downgrade refusal.
ALTER TABLE home ADD COLUMN boot_version TEXT;

-- When quiet hours started holding pushes; the summary is counted from the log when they end.
ALTER TABLE home ADD COLUMN quiet_held_since INTEGER;

-- migrate:down
ALTER TABLE home DROP COLUMN quiet_held_since;
ALTER TABLE home DROP COLUMN boot_version;
ALTER TABLE home DROP COLUMN volume_warn_pct;
ALTER TABLE home DROP COLUMN backup_error;
ALTER TABLE home DROP COLUMN last_backup_at;
ALTER TABLE home DROP COLUMN dismissed_release;
ALTER TABLE home DROP COLUMN release_checked_at;
ALTER TABLE home DROP COLUMN latest_release;
ALTER TABLE home DROP COLUMN update_check;
ALTER TABLE home DROP COLUMN recovery_codes;
ALTER TABLE home DROP COLUMN totp_on;
ALTER TABLE home DROP COLUMN totp_secret;
ALTER TABLE home DROP COLUMN tailscale_mode;
ALTER TABLE home DROP COLUMN app_pattern;
ALTER TABLE home DROP COLUMN app_days;
DROP TABLE app_sessions;
DROP INDEX jobs_app_name;
ALTER TABLE jobs DROP COLUMN secrets;
ALTER TABLE jobs DROP COLUMN restarts;
