// Delivers one notice to every subscribed browser. Never throws: a failed push must not fail the run it is about.
import { buildPushHTTPRequest } from "@pushforge/builder";
import { listSubscriptions, removeSubscription, type PushSubscription } from "./store.ts";
import { getVapid } from "./vapid.ts";

// A type, not an interface: the library wants a JSON object type with an index signature.
export type PushPayload = {
  title: string;
  body: string;
  /** Path the notification opens, relative to the Cortex origin. */
  url: string;
};

const TIMEOUT_MS = 10_000;
// The VAPID subject only identifies the sender to the push service.
const ADMIN_CONTACT = "mailto:cortex@example.com";

async function sendOne(sub: PushSubscription, payload: PushPayload): Promise<void> {
  const { privateJWK } = await getVapid();
  const { endpoint, headers, body } = await buildPushHTTPRequest({
    privateJWK,
    subscription: sub,
    message: { payload, adminContact: ADMIN_CONTACT, options: { ttl: 60 * 60, urgency: "high" } },
  });
  const res = await fetch(endpoint, { method: "POST", headers, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
  // 404 and 410 mean the browser unsubscribed or the subscription expired.
  if (res.status === 404 || res.status === 410) return removeSubscription(sub.endpoint);
  if (!res.ok) console.warn(`Push to ${new URL(sub.endpoint).host} failed: HTTP ${res.status}`);
}

export async function sendPush(payload: PushPayload): Promise<void> {
  try {
    await Promise.all(
      listSubscriptions().map((sub) =>
        sendOne(sub, payload).catch((err) => console.warn(`Push to ${new URL(sub.endpoint).host} failed: ${String(err).slice(0, 200)}`))
      )
    );
  } catch (err) {
    console.warn(`Push failed: ${String(err).slice(0, 200)}`);
  }
}
