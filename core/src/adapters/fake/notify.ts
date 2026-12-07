// A notifier stand-in for tests: pushes are recorded.
import type { Notifier, PushMessage, PushTarget } from "../../ports/notifier.ts";

export function fakeNotifier(gone: Set<string> = new Set()): Notifier & { sent: { endpoint: string; message: PushMessage }[] } {
  const sent: { endpoint: string; message: PushMessage }[] = [];
  return {
    sent,
    async send(to: PushTarget, message: PushMessage) {
      sent.push({ endpoint: to.endpoint, message });
      return gone.has(to.endpoint) ? "gone" : "sent";
    },
    async generateKeys() {
      return { privateJWK: { kty: "EC" }, publicKey: "fake-public-key" };
    },
  };
}
