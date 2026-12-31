// Shows notifications while no page is open. It keeps nothing: Cortex needs its server for everything else.
addEventListener("push", (event) => {
  const { title, body, url, tag } = event.data.json();
  event.waitUntil(registration.showNotification(title, { body, tag, icon: "/icon-192.png", data: url }));
});

addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data;
  event.waitUntil(
    clients.matchAll({ type: "window" }).then(async ([open]) => {
      if (!open) return clients.openWindow(url);
      await open.focus();
      open.postMessage({ open: url }); // the page goes there itself, which keeps what was typed
    }),
  );
});
