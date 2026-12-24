import { todayStr } from '../core/dates.js';
import { download, esc, options } from '../core/dom.js';
import { csv } from '../core/encode.js';
import { go } from '../core/router.js';
import { db, get } from '../core/store.js';
import { emptyState } from '../ui/kit.js';

// ---------- activity log ----------
const ACTION_LABEL = {
  login: 'Signed in', logout: 'Signed out', 'booking.create': 'Booking created', 'booking.status': 'Status changed', 'booking.delete': 'Booking deleted',
  'payment.add': 'Payment received', 'payment.delete': 'Payment deleted', 'voucher.create': 'Voucher created', 'voucher.edit': 'Voucher edited', 'voucher.delete': 'Voucher deleted',
  'expense.add': 'Expense added', 'block.create': 'Time blocked', 'block.delete': 'Block removed', 'customer.create': 'Customer added', 'customer.edit': 'Customer edited', 'customer.delete': 'Customer deleted',
  'package.create': 'Package added', 'package.edit': 'Package edited', 'package.delete': 'Package deleted', 'staff.create': 'Staff added', 'staff.edit': 'Staff edited', 'staff.delete': 'Staff deleted',
  'leave.request': 'Leave requested', 'leave.create': 'Leave added', 'leave.edit': 'Leave edited', 'leave.approve': 'Leave approved', 'leave.reject': 'Leave rejected', 'leave.delete': 'Leave deleted',
  'payroll.pay': 'Salary paid', 'payroll.undo': 'Salary undone', 'advance.give': 'Advance given', 'message.sent': 'Message sent', 'message.failed': 'Message failed',
  'team.rbac_on': 'Staff logins on', 'team.rbac_off': 'Staff logins off', 'team.user_add': 'Person added', 'team.user_edit': 'Access changed', 'team.role_add': 'Role created', 'team.role_edit': 'Role changed', 'team.role_delete': 'Role deleted', 'team.pin_change': 'PIN changed',
  'settings.change': 'Settings changed', 'data.backup': 'Backup taken', 'data.restore': 'Backup restored', 'data.reset': 'Data erased',
};

export function auditView(ctx) {
  const who = ctx.query.who || '';
  const q = (ctx.query.q || '').toLowerCase();
  const actions = ctx.title('Activity log', { back: true, actions: '<button class="btn btn-sm btn-ghost" data-csv>⬇ CSV</button>' });
  const people = [...new Set((db.audit || []).map((a) => a.byName))].sort();
  const list = (db.audit || []).filter((a) => (!who || a.byName === who) && (!q || `${a.action} ${ACTION_LABEL[a.action] || ''} ${a.detail}`.toLowerCase().includes(q))).slice().reverse();
  let last = '';
  const rows = list.slice(0, 400).map((a) => {
    const day = a.at.slice(0, 10);
    const head = day !== last ? `<div class="section-title" style="padding:12px 16px 4px">${esc(new Date(a.at).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }))}</div>` : '';
    last = day;
    const link = a.ref && get('bookings', a.ref) ? `#/booking/${a.ref}` : '';
    return `${head}<${link ? `a href="${link}"` : 'div'} class="item"><div class="time-box">${esc(new Date(a.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }))}</div>
      <div class="item-main"><b>${esc(ACTION_LABEL[a.action] || a.action)}</b><div class="item-sub wrap">${esc(a.detail)}</div></div><div class="item-side"><span class="muted">${esc(a.byName)}</span></div></${link ? 'a' : 'div'}>`;
  }).join('');
  ctx.el.innerHTML = `<div class="stack">
    <div class="row-wrap"><select data-who style="max-width:220px">${options([['', 'Everyone'], ...people.map((p) => [p, p])], who)}</select>
      <div class="search spacer"><input type="search" placeholder="Search activity…" value="${esc(ctx.query.q || '')}" data-q></div></div>
    <div class="card card-flush"><div class="list">${rows || emptyState('🕵️', 'No activity yet', 'Bookings, payments, edits and sign-ins are recorded here.')}</div></div>
    <p class="muted">Keeps the latest 3,000 entries on this device.</p></div>`;
  const nav = (w, qq) => go(`activity?who=${encodeURIComponent(w)}&q=${encodeURIComponent(qq)}`, { replace: true });
  ctx.el.querySelector('[data-who]').onchange = (e) => nav(e.target.value, ctx.query.q || '');
  let t;
  const input = ctx.el.querySelector('[data-q]');
  input.oninput = () => { clearTimeout(t); t = setTimeout(() => nav(who, input.value), 350); };
  if (q) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  actions.querySelector('[data-csv]').onclick = () => {
    const out = [['Time', 'Person', 'Action', 'Detail']];
    list.forEach((a) => out.push([a.at, a.byName, ACTION_LABEL[a.action] || a.action, a.detail]));
    download(`activity-${todayStr()}.csv`, csv(out), 'text/csv');
  };
}
