import { load, db } from './store.js';
import { toast } from './util.js';
import { ensureLedgers } from './accounts.js';
import { route, render, back } from './nav.js';
import { ensureRoles, rbacOn, currentUser, currentRole } from './auth.js';
import { registerSW } from './pwa.js';
import { lockNow, setupAutoLock, switchUser } from './lock.js';
import { openSheet, esc } from './util.js';
import { runOnboarding } from './onboarding.js';
import { homeView } from './views/home.js';
import { calendarView } from './views/calendar.js';
import { bookingsList, bookingDetail } from './views/bookings.js';
import { bookingForm } from './views/bookingForm.js';
import { customersList, customerDetail } from './views/customers.js';
import { packagesView } from './views/packages.js';
import { accountsHome, dayBook, ledgersList, ledgerView, trialBalanceView, profitLossView, balanceSheetView, outstandingView } from './views/accounts.js';
import { hrView } from './views/hr.js';
import { settingsView } from './views/settings.js';
import { helpView, moreView } from './views/help.js';
import { messagesView, sendNowSheet } from './views/messages.js';
import { auditView } from './views/team.js';
import { startAutomation, onOutbox, isAuto } from './messaging.js';
import { afterNextRender, applyAccess } from './nav.js';
import { can } from './auth.js';
import { docsView, docEditor, docView, bookingInvoiceView, receiptView } from './views/documents.js';
import { applyTheme, watchSystemTheme } from './theme.js';
import { assignMissingReceiptNos } from './integrity.js';

route('home', homeView, { tab: 'home' });
route('calendar', calendarView, { tab: 'calendar' });
route('bookings', bookingsList, { tab: 'bookings' });
route('bookings/new', bookingForm, { tab: 'bookings', back: true, perm: 'bookings.create' });
route('booking/:id', bookingDetail, { tab: 'bookings', back: true });
route('booking/:id/edit', bookingForm, { tab: 'bookings', back: true, perm: 'bookings.edit' });
route('customers', customersList, { tab: 'customers', perm: ['customers.contact', 'customers.edit'] });
route('customer/:id', customerDetail, { tab: 'customers', back: true, perm: ['customers.contact', 'customers.edit'] });
route('packages', packagesView, { tab: 'packages', perm: ['packages.manage', 'bookings.create'] });
route('accounts', accountsHome, { tab: 'accounts', perm: 'accounts.view' });
route('accounts/daybook', dayBook, { tab: 'accounts', back: true, perm: 'accounts.view' });
route('accounts/ledgers', ledgersList, { tab: 'accounts', back: true, perm: 'accounts.view' });
route('accounts/ledger/:id', ledgerView, { tab: 'accounts', back: true, perm: 'accounts.view' });
route('accounts/tb', trialBalanceView, { tab: 'accounts', back: true, perm: 'accounts.view' });
route('accounts/pl', profitLossView, { tab: 'accounts', back: true, perm: 'accounts.view' });
route('accounts/bs', balanceSheetView, { tab: 'accounts', back: true, perm: 'accounts.view' });
route('accounts/outstanding', outstandingView, { tab: 'accounts', back: true, perm: 'accounts.view' });
route('hr', hrView, { tab: 'hr' });
route('settings', settingsView, { tab: 'settings' });
route('help', helpView, { tab: 'help' });
route('more', moreView, { tab: 'more' });
route('messages', messagesView, { tab: 'more', back: true, perm: 'customers.contact' });
route('activity', auditView, { tab: 'more', back: true, perm: 'audit.view' });
route('docs', docsView, { tab: 'docs', perm: 'amounts.view' });
route('doc/new', docEditor, { tab: 'docs', back: true, perm: ['bookings.create', 'payments.receive'] });
route('doc/:id', docView, { tab: 'docs', back: true, perm: 'amounts.view' });
route('doc/:id/edit', docEditor, { tab: 'docs', back: true, perm: ['bookings.create', 'payments.receive'] });
route('invoice/:id', bookingInvoiceView, { tab: 'bookings', back: true, perm: 'amounts.view' });
route('receipt/:src/:pid', receiptView, { tab: 'docs', back: true, perm: 'amounts.view' });

window.addEventListener('error', (e) => { console.error(e.error || e.message); toast('Something went wrong – please try again', 'err'); });
window.addEventListener('unhandledrejection', (e) => { console.error(e.reason); });
window.addEventListener('store-error', () => toast('Could not save – storage may be full. Take a backup.', 'err', 6000));

async function boot() {
  await load();
  applyTheme();
  watchSystemTheme();
  ensureLedgers();
  assignMissingReceiptNos(); // payments made before numbered receipts existed
  registerSW((apply) => {
    const el = document.createElement('div');
    el.className = 'toast show';
    el.style.pointerEvents = 'auto';
    el.innerHTML = 'New version available <button class="btn btn-sm btn-soft" style="margin-left:8px">Update</button>';
    el.querySelector('button').onclick = apply;
    document.getElementById('toast-root').appendChild(el);
  });
  document.getElementById('back-btn').onclick = () => back();
  ensureRoles();
  document.querySelectorAll('[data-userchip]').forEach((c) => (c.onclick = accountSheet));
  if (rbacOn() || db.settings.pinHash) await lockNow();
  if (!db.settings.onboarded) await runOnboarding();
  document.getElementById('brand-name').textContent = db.settings.studioName;
  setupAutoLock();
  window.addEventListener('hashchange', () => render());
  wireMessaging();
  render();
  startAutomation();
}

// After an action queues messages: in link mode show the one-tap send sheet; with an API show the result.
function wireMessaging() {
  let buffer = [];
  const TITLES = { confirm: 'Booking saved ✓ – send updates', receipt: 'Payment saved – send receipt', delivered: 'Tell the customer', cancel: 'Inform the customer' };
  onOutbox((ev) => {
    applyAccess();
    if (ev.type === 'queued' && !ev.scheduled && !isAuto() && can('customers.contact')) {
      const first = !buffer.length;
      buffer.push(...ev.items);
      if (first) afterNextRender(() => {
        const items = buffer; buffer = [];
        const bookingId = items.find((m) => m.bookingId)?.bookingId;
        sendNowSheet(items, { bookingId, title: TITLES[items[0].kind] || 'Send updates' });
      });
    }
    if (ev.type === 'processed') {
      const ok = ev.results.filter((r) => r.ok).length;
      const bad = ev.results.length - ok;
      if (ok) toast(`✓ ${ok} WhatsApp message${ok > 1 ? 's' : ''} sent`);
      if (bad) toast(`⚠️ ${bad} message${bad > 1 ? 's' : ''} not sent yet – see Messages`, 'err', 6000);
    }
  });
}

function accountSheet() {
  const u = currentUser();
  if (!u) return;
  const sh = openSheet({ title: 'Signed in', body: `<div class="stack">
    <div class="row"><span class="avatar">${esc(u.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase())}</span><div class="item-main"><b>${esc(u.name)}</b><div class="item-sub">${esc(currentRole()?.name || '')}${u.role ? ' · ' + esc(u.role) : ''}</div></div></div>
    <div class="btn-grid"><button class="btn btn-primary" data-switch>Switch user</button><a class="btn" href="#/settings?open=account">My PIN</a></div></div>` });
  sh.el.querySelector('[data-switch]').onclick = () => { sh.close(); switchUser(); };
  sh.el.querySelector('a').onclick = () => sh.close();
}

boot().catch((e) => {
  console.error(e);
  document.getElementById('view').innerHTML = `<div class="empty"><div class="empty-icon">⚠️</div><h3>Could not start</h3><p>${String(e.message || e)}</p></div>`;
});
