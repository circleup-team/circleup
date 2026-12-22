/*
 * CircleUp ring service worker (D-14).
 *
 * Only shows and handles call notifications. It has no fetch handler and caches nothing, so it
 * never changes how the app loads. Chrome on Android can only show notifications from a service
 * worker, which is why this file exists.
 */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('notificationclick', (event) => {
  const notification = event.notification;
  const data = notification.data || {};
  const action = event.action === 'accept' || event.action === 'decline' ? event.action : 'open';
  notification.close();

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const client = windows.find((c) => c.visibilityState === 'visible') || windows[0];

      if (client) {
        if (data.kind === 'ring' && data.callId) {
          // The page answers or declines; it holds the session.
          client.postMessage({ type: 'circleup:ring-action', callId: data.callId, action });
        } else if (data.url && action !== 'decline') {
          // Missed call: the page opens the group in place, without a reload.
          client.postMessage({ type: 'circleup:open-path', path: data.url });
        }
        if (action !== 'decline') {
          try {
            await client.focus();
          } catch {
            // Focus not allowed: the page still got the message.
          }
        }
        return;
      }

      // No CircleUp tab open any more: open the call (or the group, for a missed call).
      if (action !== 'decline' && data.url) {
        await self.clients.openWindow(data.url);
      }
    })(),
  );
});
