import { useCallback, useEffect, useState } from "react";
import { toUint8Array } from "js-base64";
import { api } from "./api.ts";

/** unsupported: no push in this browser or page; blocked: permission was refused; off/on: this device's subscription. */
export type PushState = "loading" | "unsupported" | "blocked" | "off" | "on";

const supported = () =>
  typeof window !== "undefined" && window.isSecureContext && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.ready;
  return registration.pushManager.getSubscription();
}

/** Turns push notifications on or off for this browser. */
export function usePush() {
  const [state, setState] = useState<PushState>("loading");
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    if (!supported()) return setState("unsupported");
    if (Notification.permission === "denied") return setState("blocked");
    setState((await currentSubscription()) ? "on" : "off");
  }, []);

  useEffect(() => {
    void refresh().catch(() => setState("unsupported"));
  }, [refresh]);

  const enable = useCallback(async () => {
    setError("");
    try {
      if ((await Notification.requestPermission()) !== "granted") return setState("blocked");
      const res = await api.push.$get();
      if (!res.ok) throw new Error("could not reach the server");
      const { publicKey } = await res.json();
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toUint8Array(publicKey) });
      const saved = await api.push.subscribe.$post({ json: subscription.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } } });
      if (!saved.ok) throw new Error("could not save the subscription");
      setState("on");
    } catch (err) {
      setError(err instanceof Error ? err.message : "could not turn on notifications");
      await refresh();
    }
  }, [refresh]);

  const disable = useCallback(async () => {
    setError("");
    try {
      const subscription = await currentSubscription();
      if (subscription) {
        await api.push.unsubscribe.$post({ json: { endpoint: subscription.endpoint } });
        await subscription.unsubscribe();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "could not turn off notifications");
    }
    await refresh();
  }, [refresh]);

  return { state, error, enable, disable };
}
