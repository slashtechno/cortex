// The home row's settings, vault header and model choices, and the devices (signed-in browsers) that hang off it.
import type { Database } from "bun:sqlite";
import { RECOMMENDED_LIMITS, type Settings } from "@cortex/shared";
import { newId } from "./db.ts";

export type Home = Settings & {
  passwordHash: string | null;
  firstLoginAt: number | null;
  boxToken: string | null;
  sessionDays: number;
  vaultSalt: string | null;
  vaultIterations: number | null;
  vaultCheck: string | null;
  defaultProviderId: string | null;
  defaultModel: string | null;
  backgroundProviderId: string | null;
  backgroundModel: string | null;
  reviewerProviderId: string | null;
  reviewerModel: string | null;
  searchProviderId: string | null;
  searchModel: string | null;
  searchKey: string | null;
  webSearch: string;
  timeZone: string | null;
  vapid: string | null;
  vapidPublic: string | null;
  tailscaleMode: "off" | "serve" | "funnel";
  totpSecret: string | null;
  totpOn: number;
  recoveryCodes: string;
  lastBackupAt: number | null;
  backupError: string | null;
  bootVersion: string | null;
};

// A limit's column is its key in snake_case.
const limitColumns = Object.fromEntries(Object.keys(RECOMMENDED_LIMITS).map((k) => [k, k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)])) as Record<keyof Settings, string>;

const COLUMNS: Record<keyof Home, string> = {
  ...limitColumns,
  passwordHash: "password_hash",
  firstLoginAt: "first_login_at",
  boxToken: "box_token",
  sessionDays: "session_days",
  vaultSalt: "vault_salt",
  vaultIterations: "vault_iterations",
  vaultCheck: "vault_check",
  defaultProviderId: "default_provider_id",
  defaultModel: "default_model",
  backgroundProviderId: "background_provider_id",
  backgroundModel: "background_model",
  reviewerProviderId: "reviewer_provider_id",
  reviewerModel: "reviewer_model",
  searchProviderId: "search_provider_id",
  searchModel: "search_model",
  searchKey: "search_key",
  webSearch: "web_search",
  timeZone: "time_zone",
  vapid: "vapid",
  vapidPublic: "vapid_public",
  tailscaleMode: "tailscale_mode",
  totpSecret: "totp_secret",
  totpOn: "totp_on",
  recoveryCodes: "recovery_codes",
  lastBackupAt: "last_backup_at",
  backupError: "backup_error",
  bootVersion: "boot_version",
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

    /** A signed-in device by its id, if it has not expired. */
    deviceById(id: string): Device | null {
      const r = db.query<{ id: string; label: string; expires_at: number }, [string, number]>("SELECT id, label, expires_at FROM devices WHERE id = ? AND expires_at > ?").get(id, now());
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
