import { fileResponse, FILE_PREFIX } from './file-stream-worker.js';
import { activeClient, assetPath, assetVersion, clientCache, matchAsset, pinClient, pinnedClient, retireClients, unpinClient } from './js/core/client-cache.js';
import { notificationOf, readNotifyTexts } from './js/core/notify-texts.js';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil((async () => {
  await self.clients.claim();
  await caches.delete('deskway-shell');
})()));

self.addEventListener('message', (event) => {
  const type = event.data?.type;
  if (!['client-started', 'client-left'].includes(type) || !event.source?.id) return;
  const version = assetVersion(new URL(event.data.path, location.origin));
  if (!version) return;
  event.waitUntil((async () => {
    if (type === 'client-started') {
      await pinClient(await clientCache(version), event.source.id);
      event.ports[0]?.postMessage(true);
    } else {
      const kept = await pinnedClient(event.source.id);
      if (kept) await unpinClient(kept.cache, event.source.id);
    }
    await retireClients(await self.clients.matchAll({ type: 'window', includeUncontrolled: true }));
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith(FILE_PREFIX)) {
    event.respondWith(fileResponse(event, url));
    return;
  }
  if (request.method !== 'GET') return;
  const version = assetVersion(url);
  if (version) {
    event.respondWith(matchAsset(version, request).then((kept) => kept || fetch(request)));
  } else if (request.mode === 'navigate' && ['/', '/index.html', '/setup'].includes(url.pathname)) {
    event.respondWith((async () => {
      const kept = await activeClient();
      if (!kept) return fetch(request);
      if (event.resultingClientId) await pinClient(kept.cache, event.resultingClientId);
      return await kept.cache.match(assetPath(kept.version, 'index.html')) || fetch(request);
    })());
  } else if (url.pathname === '/manifest.json') {
    event.respondWith((async () => {
      const kept = await pinnedClient(event.clientId) || await activeClient();
      return (kept && await kept.cache.match(assetPath(kept.version, 'manifest.json'))) || fetch(request);
    })());
  }
});

// A web push: a terminal began to need attention while no page of this browser was in front
// (internal/server/notify.go). The names come from this browser's own copy (notify-texts.js).
self.addEventListener('push', (event) => {
  let message;
  try { message = event.data?.json(); } catch { return; }
  if (message?.type !== 'notify') return;
  event.waitUntil((async () => {
    if (message.state === 'test') return self.registration.showNotification('Deskway', { body: 'Test' });
    const { title, options } = notificationOf(message, await readNotifyTexts());
    await self.registration.showNotification(title, options);
    if (self.navigator.setAppBadge) await self.navigator.setAppBadge(message.count).catch(() => {});
  })());
});

// A click opens the terminal: in a Deskway window if one is open, else in a new one.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { device, terminal } = event.notification.data ?? {};
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window' });
    const target = windows.find((client) => client.focused) ?? windows[0];
    if (target) {
      await target.focus();
      if (device && terminal) target.postMessage({ type: 'open-terminal', device, terminal });
    } else if (device && terminal) {
      await self.clients.openWindow(`/?terminals&notified=${encodeURIComponent(device)}.${terminal}`);
    }
  })());
});
