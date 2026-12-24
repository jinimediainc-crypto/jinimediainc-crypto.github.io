import { addDays, ageText, fmtDateShort, todayStr } from '../../core/dates.js';
import { esc, options } from '../../core/dom.js';
import { fmtMoney, sum } from '../../core/format.js';
import { go } from '../../core/router.js';
import { db } from '../../core/store.js';
import { can, maskPhone } from '../../domain/auth.js';
import { customerStats } from '../../domain/customers.js';
import { avatar, emptyState } from '../../ui/kit.js';
import { customerSheet } from './sheet.js';
import { onSeg, seg } from '../../ui/seg.js';

// ---------- list ----------
export function customersList(ctx) {
  const q = (ctx.query.q || '').toLowerCase();
  const current = ctx.query.seg || 'all';
  const money = can('amounts.view');
  const contact = can('customers.contact');
  const actions = ctx.title('Customers', { actions: can('customers.edit') ? `<button class="btn btn-primary btn-sm" data-add>＋ Add</button>` : '' });
  actions.querySelector('[data-add]') && (actions.querySelector('[data-add]').onclick = () => customerSheet());
  const rows = db.customers.map((c) => ({ c, s: customerStats(c) }));
  const SEGS = [
    ['all', 'All', () => true],
    ['upcoming', 'Upcoming shoot', (r) => !!r.s.next],
    money && ['due', 'Dues', (r) => r.s.balance > 0.5],
    ['credits', 'Prepaid credit', (r) => r.s.credits > 0],
    ['milestone', 'Milestone in 30 days', (r) => r.s.milestone && r.s.milestone.days <= 30],
    ['estimate', 'Open estimate', (r) => r.s.openEstimates.length > 0],
    ['inactive', 'No visit 6 months', (r) => r.s.last && r.s.last < addDays(todayStr(), -180) && !r.s.next],
  ].filter(Boolean);
  const segFn = (SEGS.find((x) => x[0] === current) || SEGS[0])[2];
  let list = rows.filter(segFn);
  if (q) list = list.filter(({ c }) => [c.name, contact ? c.phone : '', c.babyName, contact ? c.email : '', c.source, (c.tags || []).join(' ')].join(' ').toLowerCase().includes(q));
  const sort = ctx.query.sort || 'name';
  list.sort((a, b) => sort === 'value' ? b.s.billed - a.s.billed : sort === 'recent' ? (b.s.next?.date || b.s.last || '').localeCompare(a.s.next?.date || a.s.last || '') : a.c.name.localeCompare(b.c.name));
  const totalDue = sum(rows, (r) => Math.max(0, r.s.balance));
  ctx.el.innerHTML = `<div class="stack">
    <div class="kpis">
      <div class="kpi"><small>Customers</small><b>${db.customers.length}</b></div>
      <div class="kpi"><small>Repeat customers</small><b>${rows.filter((r) => r.s.visits > 1).length}</b><span class="kpi-sub">2+ shoots</span></div>
      ${money ? `<div class="kpi"><small>To collect</small><b class="${totalDue > 0.5 ? 'danger-t' : ''}">${fmtMoney(totalDue)}</b></div>` : ''}
      <div class="kpi"><small>Prepaid sessions owed</small><b>${rows.reduce((n, r) => n + r.s.credits, 0)}</b></div>
    </div>
    ${seg('seg', SEGS, current)}
    <div class="row"><div class="search spacer"><input type="search" placeholder="Search name, phone, baby, tag…" value="${esc(ctx.query.q || '')}" data-q></div>
      <select class="w-auto" data-sort aria-label="Sort">${options([['name', 'A–Z'], ['recent', 'Recent'], ...(money ? [['value', 'Top value']] : [])], sort)}</select></div>
    <div class="card card-flush"><div class="list">${list.length ? list.map(({ c, s }) => `<a class="item" href="#/customer/${c.id}">
      ${avatar(c.name)}
      <div class="item-main"><b>${esc(c.name)}</b><div class="item-sub">${esc(maskPhone(c.phone))}${c.babyName ? ` · 👶 ${esc(c.babyName)}${c.babyDob ? ` (${esc(ageText(c.babyDob))})` : ''}` : ''}</div></div>
      <div class="item-side">${money && s.balance > 0.5 ? `<span class="badge pay-unpaid">${fmtMoney(s.balance)} due</span>` : s.next ? `<span class="badge st-confirmed">${esc(fmtDateShort(s.next.date))}</span>` : ''}
        <span class="muted">${s.credits ? `🎟️ ${s.credits} · ` : ''}${s.live.length} shoot${s.live.length === 1 ? '' : 's'}</span></div></a>`).join('')
      : emptyState('👶', q || current !== 'all' ? 'No match' : 'No customers yet', 'Customers are added automatically when you create a booking, estimate or package sale.')}</div></div>
    <p class="muted">${list.length} of ${db.customers.length} customers</p>
  </div>`;
  const keep = (extra) => { const p = new URLSearchParams({ seg: current, sort, q: ctx.query.q || '', ...extra }); return `customers?${p}`; };
  onSeg(ctx.el, 'seg', (v) => go(keep({ seg: v }), { replace: true }));
  ctx.el.querySelector('[data-sort]').onchange = (e) => go(keep({ sort: e.target.value }), { replace: true });
  const input = ctx.el.querySelector('[data-q]');
  let t;
  input.oninput = () => { clearTimeout(t); t = setTimeout(() => go(keep({ q: input.value }), { replace: true }), 300); };
  if (q) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
}
