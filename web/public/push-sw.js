// Push handlers, loaded into the generated service worker with importScripts.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    // A payload that is not JSON still shows a generic notice.
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "Cortex", {
      body: data.body || "",
      icon: "/icon-192.png",
      data: { url: data.url || "/" },
      tag: data.url,
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (windows) => {
      const open = windows[0];
      if (!open) return self.clients.openWindow(url);
      await open.focus();
      return open.navigate(url);
    })
  );
});
