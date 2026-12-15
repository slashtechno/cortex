// The service worker and this browser's push subscription.
import { api } from "./api.ts";

export const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/** iOS only delivers pushes to a page added to the Home Screen. */
export const needsHomeScreen = () => /iPad|iPhone|iPod/.test(navigator.userAgent) && !(navigator as { standalone?: boolean }).standalone && !matchMedia("(display-mode: standalone)").matches;

export function registerWorker() {
  if (!("serviceWorker" in navigator)) return;
  // The dev server serves the worker as a module; the build emits a classic script.
  void navigator.serviceWorker
    .register(import.meta.env.DEV ? "/dev-sw.js?dev-sw" : "/sw.js", { type: import.meta.env.DEV ? "module" : "classic", scope: "/" })
    .catch((e) => console.warn("Service worker not registered:", e));
}

const key = (b64: string) => {
  const raw = atob(
    b64
      .replace(/-/g, "+")
      .replace(/_/g, "/")
      .padEnd(Math.ceil(b64.length / 4) * 4, "="),
  );
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

export async function subscribe(publicKey: string) {
  if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifications are blocked for this site. Allow them in the browser's site settings.");
  const reg = await navigator.serviceWorker.ready;
  const existing = await reg.pushManager.getSubscription();
  const sub = existing ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key(publicKey) }));
  const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  return api.subscribePush({ endpoint: j.endpoint, keys: j.keys });
}

export async function unsubscribe() {
  const reg = await navigator.serviceWorker.getRegistration();
  await (await reg?.pushManager.getSubscription())?.unsubscribe();
  return api.unsubscribePush();
}

/** Closes this device's notifications for calls in tasks that no longer wait; Apple devices get no clear pushes, so pages do it. */
export async function closeStale(waiting: Set<string>) {
  if (!("serviceWorker" in navigator)) return;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return;
  for (const n of await reg.getNotifications()) if (n.tag.startsWith("action:") && !waiting.has(n.tag.split(":")[1]!)) n.close();
}

/** Closes this device's notifications for a task's run once the task is open; Apple devices get no clear pushes, so the page does it. */
export async function closeRun(taskId: string) {
  if (!("serviceWorker" in navigator)) return;
  const reg = await navigator.serviceWorker.getRegistration();
  for (const n of (await reg?.getNotifications({ tag: `run:${taskId}` })) ?? []) n.close();
}
