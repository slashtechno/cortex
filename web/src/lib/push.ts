// The service worker and this browser's push subscription.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PushState } from "@cortex/shared";
import { api } from "./api.ts";

export const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/** iOS and iPadOS offer push only to a page added to the Home Screen: Safari there has navigator.standalone, and no PushManager until then. */
export const needsHomeScreen = () => "standalone" in navigator && !(navigator as { standalone?: boolean }).standalone && !("PushManager" in window);

/** `goTo`: shows a page of the app, for a tapped notification. */
export function registerWorker(goTo: (url: string) => void) {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.addEventListener("message", (e: MessageEvent<{ goTo: string }>) => {
    goTo(e.data.goTo);
    e.ports[0]?.postMessage(null);
  });
  // The dev server serves the worker as a module; the build emits a classic script.
  void navigator.serviceWorker
    .register(import.meta.env.DEV ? "/dev-sw.js?dev-sw" : "/sw.js", { type: import.meta.env.DEV ? "module" : "classic", scope: "/" })
    .catch((e) => console.warn("Service worker not registered:", e));
}

const key = (b64: string) => Uint8Array.fromBase64(b64, { alphabet: "base64url" });

const sameKey = (a: ArrayBuffer | null, b: Uint8Array) => !!a && a.byteLength === b.byteLength && new Uint8Array(a).every((x, i) => x === b[i]);

/** A browser's refusal in words that say what to do; a browser whose push service is off or absent fails with a bare "push service error". */
function pushError(e: unknown): Error {
  if (!(e instanceof DOMException)) return e instanceof Error ? e : new Error(String(e));
  if (e.name === "NotAllowedError") return new Error("Notifications are blocked for this site. Allow them in the browser's site settings.");
  if (e.name === "AbortError") return new Error("This browser's push service is off or missing. Turn it on in its privacy settings, or use another browser.");
  return new Error(e.message);
}

/** This browser's subscription for the current key; one made for an older key is replaced, since pushes signed with the new one would fail. */
async function current(publicKey: string, create: boolean): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.ready;
  const k = key(publicKey);
  const existing = await reg.pushManager.getSubscription();
  if (existing && sameKey(existing.options.applicationServerKey, k)) return existing;
  if (!create) return null;
  await existing?.unsubscribe();
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: k });
}

const send = (sub: PushSubscription) => {
  const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  return api.subscribePush({ endpoint: j.endpoint, keys: j.keys });
};

export async function subscribe(publicKey: string) {
  if ((await Notification.requestPermission()) !== "granted") throw pushError(new DOMException("", "NotAllowedError"));
  try {
    return await send((await current(publicKey, true))!);
  } catch (e) {
    throw pushError(e);
  }
}

export async function unsubscribe() {
  const reg = await navigator.serviceWorker.getRegistration();
  await (await reg?.pushManager.getSubscription())?.unsubscribe();
  return api.unsubscribePush();
}

/** Brings core and this browser back in line once permission is granted: a subscription either side lost is made or sent again. Null when nothing changed. */
async function resync(state: PushState): Promise<PushState | null> {
  if (!pushSupported() || Notification.permission !== "granted") return null;
  const sub = await current(state.publicKey, false);
  if (state.subscribed) return sub ? null : send((await current(state.publicKey, true))!);
  return sub ? send(sub) : null;
}

/** This device's notification state, healed on load, with turning on and off. */
export function usePush(enabled = true) {
  const qc = useQueryClient();
  const set = (s: PushState) => qc.setQueryData(["push"], s);
  const state = useQuery({
    queryKey: ["push"],
    queryFn: async () => {
      const s = await api.push();
      return (await resync(s).catch(() => null)) ?? s;
    },
    enabled,
  });
  const toggle = useMutation({ mutationFn: (on: boolean) => (on ? subscribe(state.data!.publicKey) : unsubscribe()), onSuccess: set });
  return { state, toggle };
}

/** Closes this device's notifications whose tag is `stale`; Apple devices get no clear pushes, so pages do it. */
async function closeWhere(stale: (tag: string) => boolean) {
  if (!("serviceWorker" in navigator)) return;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return;
  for (const n of await reg.getNotifications()) if (stale(n.tag)) n.close();
  // A notification closed from a page fires no event in the worker, so the page recounts the app badge.
  const left = (await reg.getNotifications()).length;
  await (left ? navigator.setAppBadge?.(left) : navigator.clearAppBadge?.())?.catch(() => {});
}

/** For calls in tasks that no longer wait. */
export const closeStale = (waiting: Set<string>) => closeWhere((tag) => tag.startsWith("action:") && !waiting.has(tag.split(":")[1]!));

/** For a task's run, once the task is open. */
export const closeRun = (taskId: string) => closeWhere((tag) => tag === `run:${taskId}`);
