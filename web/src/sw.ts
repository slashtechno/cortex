// The service worker: shows a push as a notification, closes one when its tag is cleared, and opens the app on a tap.
const sw = self as unknown as ServiceWorkerGlobalScope;

type Message = { kind: "show"; tag: string; title: string; body: string; url: string } | { kind: "clear"; tag: string };

sw.addEventListener("install", () => void sw.skipWaiting());
sw.addEventListener("activate", (e) => e.waitUntil(sw.clients.claim()));

/** The installed app's icon counts the notifications still open; browsers without badges skip it. */
const badge = async () => {
  const n = (await sw.registration.getNotifications()).length;
  const nav = sw.navigator as WorkerNavigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
  await (n ? nav.setAppBadge?.(n) : nav.clearAppBadge?.())?.catch(() => {});
};

sw.addEventListener("push", (e) => {
  const m = e.data?.json() as Message | undefined;
  if (!m) return;
  e.waitUntil(
    (m.kind === "show"
      ? sw.registration.showNotification(m.title, { body: m.body, tag: m.tag, data: { url: m.url }, icon: "/icon-192.png", badge: "/icon-192.png" })
      : sw.registration.getNotifications({ tag: m.tag }).then((ns) => ns.forEach((n) => void n.close()))
    ).then(badge),
  );
});

sw.addEventListener("notificationclose", (e) => e.waitUntil(badge()));

/** Asks an open window to go to `url` itself, which keeps its unsent message and files. False when it does not answer, such as a page from before this worker. */
const goTo = (w: WindowClient, url: string) =>
  new Promise<boolean>((done) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => done(true);
    setTimeout(() => done(false), 2000);
    w.postMessage({ goTo: url }, [port2]);
  });

sw.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(badge());
  const url = (e.notification.data as { url?: string } | null)?.url ?? "/";
  e.waitUntil(
    sw.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (windows) => {
      const open = windows.find((w) => new URL(w.url).origin === sw.location.origin);
      if (!open) return void (await sw.clients.openWindow(url));
      await open.focus();
      if (!(await goTo(open, url))) await open.navigate(url).catch(() => {});
    }),
  );
});
