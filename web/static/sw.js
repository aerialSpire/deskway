// The client's shell, kept for when the network is not there: the page, its scripts, styles,
// texts and icons. Always from the network first, so a new version shows on the next load; the
// kept copy only when the network fails, and then the page says it cannot reach the server.
// Nothing of the API or the signaling socket is kept.
importScripts('/file-stream-worker.js');

const CACHE = 'deskway-shell';
const SHELL_DEPENDENCIES = {
  '/': ['/js/page-head.js', '/shell.css'],
  '/setup': ['/js/page-head.js', '/shell.css'],
  '/js/views/scan-open.js': ['/vendor/qrcode.mjs'],
  '/js/host-key.js': ['/proto/password-unicode.js'],
  '/js/main.js': ['/js/appearance.js', '/js/own-launch.js'],
  '/js/views/common.js': ['/icons/mark-controller.svg', '/js/appearance.js', '/js/ui/window-title.js', '/js/views/scan-open.js'],
  '/js/views/login.js': ['/js/own-launch.js'],
  '/js/views/takeover.js': ['/js/own-launch.js'],
  '/js/views/vitals.js': ['/js/ui/tip.js'],
  '/manifest.json': ['/icons/terminal-192.png'],
  '/js/ui/terminal/shell/card.js': ['/js/ui/terminal/shell/terminal-icons/terminal.svg'],
  '/i18n/en.json': ['/i18n/shared/en.json'],
  '/i18n/zh-Hans.json': ['/i18n/shared/zh-Hans.json'],
  '/i18n/zh-Hant.json': ['/i18n/shared/zh-Hant.json'],
};

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin === location.origin && url.pathname.startsWith(FILE_PREFIX)) {
    e.respondWith(fileResponse(e, url));
    return;
  }
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname === '/mcp' ||
      ['/api/', '/ws/', '/oauth/', '/.well-known/'].some((prefix) => url.pathname.startsWith(prefix))) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(e.request);
      if (res.ok) {
        for (const path of SHELL_DEPENDENCIES[url.pathname] || []) {
          // Keep the new dependency available before updating the offline copy of its importer.
          const dependency = new URL(path, url);
          try {
            if (!await cache.match(dependency)) await cache.add(dependency);
          } catch {
            return res;
          }
        }
        await cache.put(e.request, res.clone());
      }
      return res;
    } catch (err) {
      const kept = await cache.match(e.request, { ignoreSearch: true }) || (e.request.mode === 'navigate' ? await cache.match('./') : null);
      if (kept) return kept;
      throw err;
    }
  })());
});
