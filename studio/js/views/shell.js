import { esc, openSheet, toast } from '../core/dom.js';
import { afterNextRender } from '../core/router.js';
import { can, currentRole, currentUser, rbacOn } from '../domain/auth.js';
import { failedItems, isAuto, onOutbox, pendingItems } from '../services/messaging.js';
import { switchUser } from './lock.js';
import { sendNowSheet } from './messages.js';
import { avatar } from '../ui/kit.js';

// After an action queues messages: in link mode show the one-tap send sheet; with an API show the result.
export function wireMessaging() {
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

export function accountSheet() {
  const u = currentUser();
  if (!u) return;
  const sh = openSheet({ title: 'Signed in', body: `<div class="stack">
    <div class="row">${avatar(u.name)}<div class="item-main"><b>${esc(u.name)}</b><div class="item-sub">${esc(currentRole()?.name || '')}${u.role ? ' · ' + esc(u.role) : ''}</div></div></div>
    <div class="btn-grid"><button class="btn btn-primary" data-switch>Switch user</button><a class="btn" href="#/settings?open=account">My PIN</a></div></div>` });
  sh.el.querySelector('[data-switch]').onclick = () => { sh.close(); switchUser(); };
  sh.el.querySelector('a').onclick = () => sh.close();
}

// Show/hide navigation by permission and refresh the signed-in user chip.
export function applyAccess() {
  document.querySelectorAll('[data-perm]').forEach((n) => { n.hidden = !n.dataset.perm.split(' ').some(can); });
  const n = isAuto() ? failedItems().length : pendingItems().filter((m) => m.dueAt <= Date.now()).length;
  document.querySelectorAll('[data-msgcount]').forEach((b) => { b.hidden = !n || !can('customers.contact'); b.textContent = n; });
  const u = currentUser();
  document.querySelectorAll('[data-userchip]').forEach((chip) => {
    chip.hidden = !(rbacOn() && u);
    if (u) chip.innerHTML = `${avatar(u.name)}<span class="uc-text"><b>${esc(u.name)}</b><small>${esc(currentRole()?.name || '')}</small></span>`;
  });
}

// Route policy for the router: a route's meta.perm lists permissions, any one of which opens it.
export const routeAllowed = (meta) => { const perms = [].concat(meta.perm || []); return !perms.length || perms.some(can); };

export function accessDenied(ctx) {
  ctx.title('No access', { back: true });
  ctx.el.innerHTML = `<div class="empty"><div class="empty-icon">🔒</div><h3>You don’t have access to this</h3><p>Ask the owner to give your role permission in Settings → Team & roles.</p><a class="btn btn-primary" href="#/home">Go home</a></div>`;
}

// Installed app: offer the new version when the service worker has one waiting.
export function showUpdateToast(apply) {
  const el = document.createElement('div');
  el.className = 'toast show toast-action';
  el.innerHTML = 'New version available <button class="btn btn-sm btn-soft">Update</button>';
  el.querySelector('button').onclick = apply;
  document.getElementById('toast-root').appendChild(el);
}
