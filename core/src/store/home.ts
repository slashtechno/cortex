// The home row's settings, vault header and model choices, and the devices (signed-in browsers) that hang off it.
import type { Database } from "bun:sqlite";
import { newId } from "./db.ts";

export type Home = {
  passwordHash: string | null;
  firstLoginAt: number | null;
  boxToken: string | null;
  sessionDays: number;
  jobsPerTask: number;
  jobMinutes: number;
  jobLogMb: number;
  jobRunsInARow: number;
  trashDays: number;
  maxSteps: number;
  commandSeconds: number;
  reviewerSeconds: number;
  compactAt: number;
  resultShare: number;
  resultChars: number;
  hostedWindow: number;
  memoryTokens: number;
  watchItems: number;
  stageHours: number;
  jobDays: number;
  backupsKept: number;
  vaultSalt: string | null;
  vaultIterations: number | null;
  vaultCheck: string | null;
  defaultProviderId: string | null;
  defaultModel: string | null;
  backgroundProviderId: string | null;
  backgroundModel: string | null;
  reviewerProviderId: string | null;
  reviewerModel: string | null;
  searchKey: string | null;
  quietStart: string | null;
  quietEnd: string | null;
  timeZone: string | null;
  vapid: string | null;
  vapidPublic: string | null;
  appDays: number;
  appPattern: string | null;
  tailscaleMode: "off" | "serve" | "funnel";
  totpSecret: string | null;
  totpOn: number;
  recoveryCodes: string;
  updateCheck: number;
  latestRelease: string | null;
  releaseCheckedAt: number | null;
  dismissedRelease: string | null;
  lastBackupAt: number | null;
  backupError: string | null;
  volumeWarnPct: number;
  bootVersion: string | null;
  quietHeldSince: number | null;
};

const COLUMNS: Record<keyof Home, string> = {
  passwordHash: "password_hash",
  firstLoginAt: "first_login_at",
  boxToken: "box_token",
  sessionDays: "session_days",
  jobsPerTask: "jobs_per_task",
  jobMinutes: "job_minutes",
  jobLogMb: "job_log_mb",
  jobRunsInARow: "job_runs_in_a_row",
  trashDays: "trash_days",
  maxSteps: "max_steps",
  commandSeconds: "command_seconds",
  reviewerSeconds: "reviewer_seconds",
  compactAt: "compact_at",
  resultShare: "result_share",
  resultChars: "result_chars",
  hostedWindow: "hosted_window",
  memoryTokens: "memory_tokens",
  watchItems: "watch_items",
  stageHours: "stage_hours",
  jobDays: "job_days",
  backupsKept: "backups_kept",
  vaultSalt: "vault_salt",
  vaultIterations: "vault_iterations",
  vaultCheck: "vault_check",
  defaultProviderId: "default_provider_id",
  defaultModel: "default_model",
  backgroundProviderId: "background_provider_id",
  backgroundModel: "background_model",
  reviewerProviderId: "reviewer_provider_id",
  reviewerModel: "reviewer_model",
  searchKey: "search_key",
  quietStart: "quiet_start",
  quietEnd: "quiet_end",
  timeZone: "time_zone",
  vapid: "vapid",
  vapidPublic: "vapid_public",
  appDays: "app_days",
  appPattern: "app_pattern",
  tailscaleMode: "tailscale_mode",
  totpSecret: "totp_secret",
  totpOn: "totp_on",
  recoveryCodes: "recovery_codes",
  updateCheck: "update_check",
  latestRelease: "latest_release",
  releaseCheckedAt: "release_checked_at",
  dismissedRelease: "dismissed_release",
  lastBackupAt: "last_backup_at",
  backupError: "backup_error",
  volumeWarnPct: "volume_warn_pct",
  bootVersion: "boot_version",
  quietHeldSince: "quiet_held_since",
};
const SELECT = `SELECT ${Object.entries(COLUMNS)
  .map(([k, c]) => `${c} AS ${k}`)
  .join(", ")} FROM home`;

export type Device = { id: string; label: string; expiresAt: number };

/** A browser's push subscription and the notification tags it was sent and not yet told to clear. */
export type PushDevice = { id: string; subscription: { endpoint: string; keys: { p256dh: string; auth: string } }; tags: string[] };

export function createHomeRows(db: Database, now: () => number) {
  return {
    home(): Home {
      return db.query<Home, []>(SELECT).get()!;
    },

    setHome(patch: Partial<Home>) {
      const keys = Object.keys(patch) as (keyof Home)[];
      if (!keys.length) return;
      db.run(
        `UPDATE home SET ${keys.map((k) => `${COLUMNS[k]} = ?`).join(", ")}`,
        keys.map((k) => patch[k] ?? null),
      );
    },

    createDevice(o: { sessionHash: string; label: string; expiresAt: number }): string {
      const id = newId("d");
      db.run("INSERT INTO devices (id, home_id, session_hash, label, created_at, seen_at, expires_at) VALUES (?, 'home', ?, ?, ?, ?, ?)", [id, o.sessionHash, o.label, now(), now(), o.expiresAt]);
      return id;
    },

    /** The device for a session hash, if it has not expired. */
    device(sessionHash: string): Device | null {
      const r = db
        .query<{ id: string; label: string; expires_at: number }, [string, number]>("SELECT id, label, expires_at FROM devices WHERE session_hash = ? AND expires_at > ?")
        .get(sessionHash, now());
      return r ? { id: r.id, label: r.label, expiresAt: r.expires_at } : null;
    },

    touchDevice(id: string, expiresAt: number) {
      db.run("UPDATE devices SET seen_at = ?, expires_at = ? WHERE id = ?", [now(), expiresAt, id]);
    },

    /** Signs out every device, or every one but `keep`. */
    deleteDevices(keep?: string) {
      db.run("DELETE FROM devices WHERE id IS NOT ?", [keep ?? null]);
    },

    deleteDevice(sessionHash: string) {
      db.run("DELETE FROM devices WHERE session_hash = ?", [sessionHash]);
    },

    devicePush(id: string): boolean {
      return !!db.query<{ push: string | null }, [string]>("SELECT push FROM devices WHERE id = ?").get(id)?.push;
    },

    /** Null turns pushes off for the device. One endpoint belongs to one device. */
    setDevicePush(id: string, subscription: PushDevice["subscription"] | null) {
      if (subscription) db.run("UPDATE devices SET push = NULL, push_tags = '[]' WHERE id IS NOT ? AND json_extract(push, '$.endpoint') = ?", [id, subscription.endpoint]);
      db.run("UPDATE devices SET push = ?, push_tags = '[]' WHERE id = ?", [subscription ? JSON.stringify(subscription) : null, id]);
    },

    pushDevices(): PushDevice[] {
      return db
        .query<{ id: string; push: string; push_tags: string }, [number]>("SELECT id, push, push_tags FROM devices WHERE push IS NOT NULL AND expires_at > ?")
        .all(now())
        .map((r) => ({ id: r.id, subscription: JSON.parse(r.push), tags: JSON.parse(r.push_tags) }));
    },

    setDeviceTags(id: string, tags: string[]) {
      db.run("UPDATE devices SET push_tags = ? WHERE id = ?", [JSON.stringify(tags), id]);
    },

    sweepDevices() {
      db.run("DELETE FROM devices WHERE expires_at <= ?", [now()]);
    },
  };
}
