import { load, db } from './store.js';
import { toast } from './util.js';
import { ensureLedgers } from './accounts.js';
import { route, render, back } from './nav.js';
import { registerSW } from './pwa.js';
import { lockNow, setupAutoLock } from './lock.js';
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

route('home', homeView, { tab: 'home' });
route('calendar', calendarView, { tab: 'calendar' });
route('bookings', bookingsList, { tab: 'bookings' });
route('bookings/new', bookingForm, { tab: 'bookings', back: true });
route('booking/:id', bookingDetail, { tab: 'bookings', back: true });
route('booking/:id/edit', bookingForm, { tab: 'bookings', back: true });
route('customers', customersList, { tab: 'customers' });
route('customer/:id', customerDetail, { tab: 'customers', back: true });
route('packages', packagesView, { tab: 'packages' });
route('accounts', accountsHome, { tab: 'accounts' });
route('accounts/daybook', dayBook, { tab: 'accounts', back: true });
route('accounts/ledgers', ledgersList, { tab: 'accounts', back: true });
route('accounts/ledger/:id', ledgerView, { tab: 'accounts', back: true });
route('accounts/tb', trialBalanceView, { tab: 'accounts', back: true });
route('accounts/pl', profitLossView, { tab: 'accounts', back: true });
route('accounts/bs', balanceSheetView, { tab: 'accounts', back: true });
route('accounts/outstanding', outstandingView, { tab: 'accounts', back: true });
route('hr', hrView, { tab: 'hr' });
route('settings', settingsView, { tab: 'settings' });
route('help', helpView, { tab: 'help' });
route('more', moreView, { tab: 'more' });

window.addEventListener('error', (e) => { console.error(e.error || e.message); toast('Something went wrong – please try again', 'err'); });
window.addEventListener('unhandledrejection', (e) => { console.error(e.reason); });
window.addEventListener('store-error', () => toast('Could not save – storage may be full. Take a backup.', 'err', 6000));

async function boot() {
  await load();
  ensureLedgers();
  registerSW((apply) => {
    const el = document.createElement('div');
    el.className = 'toast show';
    el.style.pointerEvents = 'auto';
    el.innerHTML = 'New version available <button class="btn btn-sm btn-soft" style="margin-left:8px">Update</button>';
    el.querySelector('button').onclick = apply;
    document.getElementById('toast-root').appendChild(el);
  });
  document.getElementById('back-btn').onclick = () => back();
  if (db.settings.pinHash) await lockNow();
  if (!db.settings.onboarded) await runOnboarding();
  document.getElementById('brand-name').textContent = db.settings.studioName;
  setupAutoLock();
  window.addEventListener('hashchange', () => render());
  render();
}

boot().catch((e) => {
  console.error(e);
  document.getElementById('view').innerHTML = `<div class="empty"><div class="empty-icon">⚠️</div><h3>Could not start</h3><p>${String(e.message || e)}</p></div>`;
});
