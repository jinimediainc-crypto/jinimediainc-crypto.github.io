// Offline-first service worker. Bump VERSION whenever app files change.
const VERSION = 'studio-desk-v1.3.1';
const ASSETS = [
  './', 'index.html', 'book.html', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png',
  'icons/maskable-512.png', 'icons/apple-touch-icon.png', 'css/base.css', 'css/calendar.css', 'css/components.css',
  'css/crm.css', 'css/documents.css', 'css/forms.css', 'css/layout.css', 'css/messaging.css', 'css/overlays.css',
  'css/settings.css', 'css/utilities.css', 'js/app.js', 'js/book.js', 'js/core/dates.js', 'js/core/dom.js',
  'js/core/encode.js', 'js/core/events.js', 'js/core/format.js', 'js/core/router.js', 'js/core/store.js',
  'js/domain/accounts.js', 'js/domain/auth.js', 'js/domain/bookings.js', 'js/domain/customers.js',
  'js/domain/docnum.js', 'js/domain/documents.js', 'js/domain/hr.js', 'js/domain/integrity.js',
  'js/domain/payments.js', 'js/domain/plans.js', 'js/domain/schedule.js', 'js/routes.js',
  'js/services/bookingLink.js', 'js/services/messaging.js', 'js/services/notify.js', 'js/services/pwa.js',
  'js/services/sample.js', 'js/services/theme.js', 'js/ui/customerPicker.js', 'js/ui/kit.js', 'js/ui/money.js',
  'js/ui/seg.js', 'js/vendor/qrcode.js', 'js/views/accounts/daybook.js', 'js/views/accounts/home.js',
  'js/views/accounts/ledgers.js', 'js/views/accounts/parts.js', 'js/views/accounts/reports.js',
  'js/views/accounts/vouchers.js', 'js/views/activity.js', 'js/views/bookings/detail.js', 'js/views/bookings/form.js',
  'js/views/bookings/list.js', 'js/views/bookings/notifySheet.js', 'js/views/bookings/paymentSheet.js',
  'js/views/bookings/row.js', 'js/views/calendar/blockSheet.js', 'js/views/calendar/index.js',
  'js/views/customers/detail.js', 'js/views/customers/list.js', 'js/views/customers/sheet.js',
  'js/views/docs/editor.js', 'js/views/docs/list.js', 'js/views/docs/paper.js', 'js/views/docs/print.js',
  'js/views/docs/view.js', 'js/views/help.js', 'js/views/home.js', 'js/views/hr/index.js', 'js/views/hr/payslip.js',
  'js/views/hr/sheets.js', 'js/views/lock.js', 'js/views/messages.js', 'js/views/onboarding.js',
  'js/views/packages/list.js', 'js/views/packages/plans.js', 'js/views/settings/appearance.js',
  'js/views/settings/backup.js', 'js/views/settings/documents.js', 'js/views/settings/health.js',
  'js/views/settings/index.js', 'js/views/settings/messaging.js', 'js/views/settings/reopen.js',
  'js/views/settings/team.js', 'js/views/shell.js',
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
