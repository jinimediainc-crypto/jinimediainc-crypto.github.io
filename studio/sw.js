// Offline-first service worker. Bump VERSION whenever app files change.
const VERSION = 'studio-desk-v1.2.0';
const ASSETS = [
  './', 'index.html', 'book.html', 'manifest.webmanifest', 'css/app.css',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png',
  'js/app.js', 'js/store.js', 'js/util.js', 'js/nav.js', 'js/pwa.js', 'js/lock.js', 'js/onboarding.js', 'js/sample.js',
  'js/accounts.js', 'js/bookings.js', 'js/schedule.js', 'js/notify.js', 'js/hr.js', 'js/bookingLink.js', 'js/book.js',
  'js/auth.js', 'js/events.js', 'js/messaging.js', 'js/theme.js', 'js/docnum.js', 'js/documents.js', 'js/plans.js', 'js/integrity.js',
  'js/vendor/qrcode.js',
  'js/views/common.js', 'js/views/home.js', 'js/views/calendar.js', 'js/views/bookings.js', 'js/views/bookingForm.js',
  'js/views/customers.js', 'js/views/packages.js', 'js/views/accounts.js', 'js/views/hr.js', 'js/views/settings.js', 'js/views/help.js',
  'js/views/messages.js', 'js/views/team.js', 'js/views/messagingSettings.js',
  'js/views/documents.js', 'js/views/plans.js', 'js/views/settingsExtra.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS)));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (e) => { if (e.data === 'skipWaiting') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (req.mode === 'navigate') {
    const page = url.pathname.endsWith('book.html') ? 'book.html' : 'index.html';
    e.respondWith(fetch(req).catch(() => caches.match(page)));
    return;
  }
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
      return res;
    })),
  );
});
