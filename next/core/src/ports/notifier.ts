// The notifier port: delivering one Web Push message to one browser subscription.
export type PushTarget = { endpoint: string; keys: { p256dh: string; auth: string } };

/** `clear` closes the notification with this tag on the device; otherwise one is shown. */
export type PushMessage = { kind: "show"; tag: string; title: string; body: string; url: string } | { kind: "clear"; tag: string };

/** `gone`: the browser unsubscribed or the subscription expired, so it should be forgotten. */
export type PushResult = "sent" | "gone" | "failed";

export type VapidKeys = { privateJWK: JsonWebKey; publicKey: string };

export interface Notifier {
  send(to: PushTarget, message: PushMessage, keys: VapidKeys): Promise<PushResult>;
  /** A new identity, made once and kept sealed on the home row. */
  generateKeys(): Promise<VapidKeys>;
}
