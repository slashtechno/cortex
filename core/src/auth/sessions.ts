// Sessions are device rows keyed by the sha256 of an opaque cookie value; signing out deletes the row.
import { DAY_MS } from "@cortex/shared";
import { createHash, randomBytes } from "node:crypto";
import type { Device, Store } from "../store/index.ts";

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export function createSessions(store: Store, now: () => number = Date.now) {
  return {
    create(label: string, days: number): { token: string; expiresAt: number } {
      const token = randomBytes(32).toString("base64url");
      const expiresAt = now() + days * DAY_MS;
      store.tx(() => {
        store.createDevice({ sessionHash: hash(token), label: label.slice(0, 200), expiresAt });
        if (!store.home().firstLoginAt) store.setHome({ firstLoginAt: now() });
      });
      return { token, expiresAt };
    },

    /** The device for a cookie value; its expiry slides forward once half the lifetime has passed. */
    verify(token: string | undefined, days: number): Device | null {
      if (!token) return null;
      const d = store.device(hash(token));
      if (d && d.expiresAt - now() < (days * DAY_MS) / 2) store.touchDevice(d.id, now() + days * DAY_MS);
      return d;
    },

    revoke(token: string | undefined) {
      if (token) store.deleteDevice(hash(token));
    },
  };
}
