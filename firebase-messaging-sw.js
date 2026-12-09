// Service worker for push notifications (Firebase Cloud Messaging).
// The page registers it as firebase-messaging-sw.js?config=<json>, so the
// Firebase config lives in one place (js/firebase-config.js).

importScripts(
  'https://www.gstatic.com/firebasejs/13.4.0/firebase-app-compat.js',
  'https://www.gstatic.com/firebasejs/13.4.0/firebase-messaging-compat.js',
);

try {
  const config = JSON.parse(new URL(self.location.href).searchParams.get('config') || 'null');
  if (config) {
    firebase.initializeApp(config);
    // Messages that carry a `webpush.notification` are shown by the SDK automatically
    // while no Self/Status window is focused; clicking opens `fcmOptions.link`.
    firebase.messaging();
  }
} catch (e) {
  console.error('[sw] Firebase messaging not started', e);
}

// A push arrived while the app is closed: put a dot on the app icon (installed
// app only). The app sets the exact count, or clears it, when it next opens.
self.addEventListener('push', (event) => {
  if (self.navigator && 'setAppBadge' in self.navigator) {
    event.waitUntil(self.navigator.setAppBadge().catch(() => {}));
  }
});

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

// Clicks on notifications the page shows itself (the in-browser fallback).
self.addEventListener('notificationclick', (event) => {
  const url = event.notification.data && event.notification.data.url;
  if (!url) return; // FCM notifications are handled by the SDK
  event.notification.close();
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (new URL(w.url).origin === self.location.origin) {
        await w.focus();
        w.postMessage({ type: 'open-circle', url });
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
