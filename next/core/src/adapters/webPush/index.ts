// Web Push behind the notifier port: one encrypted request per subscription, signed with the VAPID key.
import { createHash } from "node:crypto";
import { buildPushHTTPRequest } from "@pushforge/builder";
import type { Notifier, PushMessage, PushResult, PushTarget, VapidKeys } from "../../ports/notifier.ts";

const TIMEOUT_MS = 10_000;
// The VAPID subject only identifies the sender to the push service.
const CONTACT = "mailto:cortex@localhost";

// A pending message with the same topic is replaced, so an offline phone gets the clear instead of a stale notice.
const topic = (tag: string) => createHash("sha256").update(tag).digest("base64url").slice(0, 32);

export function webPush(o: { fetch?: typeof fetch } = {}): Notifier {
  const send = o.fetch ?? fetch;
  return {
    async send(to: PushTarget, message: PushMessage, keys: VapidKeys): Promise<PushResult> {
      try {
        const { endpoint, headers, body } = await buildPushHTTPRequest({
          privateJWK: keys.privateJWK,
          subscription: to,
          message: { payload: message, adminContact: CONTACT, options: { ttl: 24 * 3600, topic: topic(message.tag), urgency: message.kind === "show" ? "high" : "low" } },
        });
        // A push service never redirects; following one would send the request somewhere unchecked.
        const res = await send(endpoint, { method: "POST", headers, body, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (res.status === 404 || res.status === 410) return "gone";
        if (res.status >= 300 && res.status < 400) {
          console.warn(`core: push to ${new URL(to.endpoint).host} answered a redirect; not followed`);
          return "failed";
        }
        if (!res.ok) console.warn(`core: push to ${new URL(to.endpoint).host} failed: HTTP ${res.status}`);
        return res.ok ? "sent" : "failed";
      } catch (e) {
        console.warn(`core: push to ${URL.canParse(to.endpoint) ? new URL(to.endpoint).host : "a device"} failed: ${String(e).slice(0, 200)}`);
        return "failed";
      }
    },

    async generateKeys(): Promise<VapidKeys> {
      const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
      return {
        privateJWK: await crypto.subtle.exportKey("jwk", pair.privateKey),
        publicKey: Buffer.from(await crypto.subtle.exportKey("raw", pair.publicKey)).toString("base64url"),
      };
    },
  };
}
