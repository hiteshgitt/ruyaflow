/* RuyaFlow service worker: desktop notifications only (no offline caching). */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: event.data ? event.data.text() : "RuyaFlow" };
  }
  const canStart = Boolean(data.canStart);
  event.waitUntil(
    self.registration.showNotification(data.title || "RuyaFlow", {
      body: data.body || "",
      tag: data.id || undefined,
      data: { id: data.id || null, href: data.href || "/", canStart },
      // Work handed over stays on screen until the person acts on it.
      requireInteraction: canStart,
      actions: canStart
        ? [
            { action: "start", title: "Start timer" },
            { action: "open", title: "Open" },
          ]
        : [],
    }),
  );
});

async function openApp(href) {
  const url = new URL(href || "/", self.location.origin).href;
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const w of windows) {
    if (new URL(w.url).origin === self.location.origin) {
      await w.focus();
      if ("navigate" in w) await w.navigate(url).catch(() => {});
      return;
    }
  }
  await self.clients.openWindow(url);
}

self.addEventListener("notificationclick", (event) => {
  const n = event.notification;
  const data = n.data || {};
  n.close();
  event.waitUntil(
    (async () => {
      if (event.action === "start" && data.id) {
        try {
          await fetch("/api/timer/start", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ notificationId: data.id }),
          });
        } catch {
          // Opening the page below still lets them start by hand.
        }
      }
      await openApp(data.href);
    })(),
  );
});
