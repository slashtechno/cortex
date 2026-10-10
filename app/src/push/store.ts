// Browsers that turned on push notifications. A dead endpoint is removed when the push service says it is gone.
import { db } from "../db/client.ts";

export interface PushSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

interface Row {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export const listSubscriptions = (): PushSubscription[] =>
  db
    .query<Row, []>("SELECT endpoint, p256dh, auth FROM push_subscriptions")
    .all()
    .map((r) => ({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } }));

export function saveSubscription(sub: PushSubscription): void {
  db.query("INSERT OR REPLACE INTO push_subscriptions (endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?)").run(
    sub.endpoint,
    sub.keys.p256dh,
    sub.keys.auth,
    new Date().toISOString()
  );
}

export const removeSubscription = (endpoint: string): void => void db.query("DELETE FROM push_subscriptions WHERE endpoint = ?").run(endpoint);
