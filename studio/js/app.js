// Entry point: boots storage, theme, access and automation, then hands over to the router.
import { toast } from './core/dom.js';
import { back, configureRouter, render } from './core/router.js';
import { db, load } from './core/store.js';
import { ensureLedgers } from './domain/accounts.js';
import { ensureRoles, rbacOn } from './domain/auth.js';
import { assignMissingReceiptNos } from './domain/integrity.js';
import { startAutomation } from './services/messaging.js';
import { registerSW } from './services/pwa.js';
import { applyTheme, watchSystemTheme } from './services/theme.js';
import { lockNow, setupAutoLock } from './views/lock.js';
import { runOnboarding } from './views/onboarding.js';
import { accessDenied, accountSheet, applyAccess, routeAllowed, showUpdateToast, wireMessaging } from './views/shell.js';
import './routes.js';

window.addEventListener('error', (e) => { console.error(e.error || e.message); toast('Something went wrong – please try again', 'err'); });
window.addEventListener('unhandledrejection', (e) => { console.error(e.reason); });
window.addEventListener('store-error', () => toast('Could not save – storage may be full. Take a backup.', 'err', 6000));

async function boot() {
  await load();
  applyTheme();
  watchSystemTheme();
  ensureLedgers();
  assignMissingReceiptNos(); // payments made before numbered receipts existed
  registerSW(showUpdateToast);
  configureRouter({ allowed: routeAllowed, denied: accessDenied, afterRoute: applyAccess });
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

boot().catch((e) => {
  console.error(e);
  document.getElementById('view').innerHTML = `<div class="empty"><div class="empty-icon">⚠️</div><h3>Could not start</h3><p>${String(e.message || e)}</p></div>`;
});
