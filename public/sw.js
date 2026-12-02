const CACHE_NAME = 'remember-v19';
const ASSETS = ['/', '/index.html'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Signed media URLs must never be cached: they expire, and a cached copy
// would outlive the signature that authorised it.
function isSignedMedia(url) {
  return url.includes('r2.cloudflarestorage.com')
    || url.includes('.r2.dev')
    || url.includes('X-Amz-Signature')
    || url.includes('X-Amz-Credential');
}

// Network-first strategy: always try fresh, fall back to cache
self.addEventListener('fetch', (event) => {
  // Skip API calls, Supabase requests and signed media
  if (event.request.url.includes('/api/') || event.request.url.includes('supabase')) return;
  if (isSignedMedia(event.request.url)) return;
  event.respondWith(
    fetch(event.request)
      .then(response => {
        const clone = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});

// Handle push notifications
self.addEventListener('push', (event) => {
  const data = event.data?.json() || {};
  // Use unique tag based on content to avoid collapsing different notifications
  const tag = data.title?.includes('check-in') ? 'new-checkin-' + Date.now()
    : data.title?.includes('Reply') ? 'client-reply-' + Date.now()
    : 'coach-response-' + Date.now();
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(data.title || 'Remember', {
        body: data.body || 'You have a new notification',
        icon: '/app-icon-192.png',
        badge: '/app-icon-192.png',
        tag,
        data: { url: data.url || '/dashboard' },
      }),
      // Notify open app windows to refresh their badge/data
      (async () => {
        try {
          const allClients = await clients.matchAll({ type: 'window' });
          for (const client of allClients) {
            client.postMessage({ type: 'PUSH_RECEIVED', title: data.title, badge: data.badge });
          }
          // Set app badge from push payload.
          // setAppBadge() works in the Service Worker on Chrome/Edge/Samsung
          // Internet and on iOS/iPadOS 16.4+ for installed (homescreen) web
          // apps with notification permission — iOS does NOT badge web-app
          // icons from the notification count, so this call is the only way
          // the badge appears while the app is closed.
          // The server omits `badge` when it couldn't compute the count; only
          // then fall back to the visible-notification count. An explicit
          // badge of 0 clears the badge on purpose.
          if ('setAppBadge' in navigator) {
            const count = Number(data.badge);
            if (Number.isInteger(count) && count >= 0) {
              if (count > 0) await navigator.setAppBadge(count);
              else await navigator.clearAppBadge();
            } else {
              const notifications = await self.registration.getNotifications();
              await navigator.setAppBadge(notifications.length + 1);
            }
          }
        } catch (e) {
          // Badge API may not be available — non-critical, ignore silently
        }
      })(),
    ])
  );
});

// Handle notification click — navigate to the correct page
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetPath = event.notification.data?.url || '/';
  const targetUrl = new URL(targetPath, self.location.origin).href;
  event.waitUntil(
    Promise.all([
      // Clear badge when user taps notification
      (async () => {
        try {
          const remaining = await self.registration.getNotifications();
          if (remaining.length === 0 && 'clearAppBadge' in navigator) {
            await navigator.clearAppBadge();
          } else if ('setAppBadge' in navigator) {
            await navigator.setAppBadge(remaining.length);
          }
        } catch {}
      })(),
      clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windowClients => {
        for (const client of windowClients) {
          if (client.url.includes(self.location.origin) && 'focus' in client) {
            client.navigate(targetUrl);
            return client.focus();
          }
        }
        return clients.openWindow(targetUrl);
      }),
    ])
  );
});

// Message handler for badge updates from main app
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SET_BADGE') {
    const count = event.data.count || 0;
    if (count > 0 && 'setAppBadge' in navigator) {
      navigator.setAppBadge(count).catch(() => {});
    } else if ('clearAppBadge' in navigator) {
      navigator.clearAppBadge().catch(() => {});
    }
  }
});
