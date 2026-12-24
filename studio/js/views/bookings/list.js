import { fmtDate, monthKey, todayStr } from '../../core/dates.js';
import { esc } from '../../core/dom.js';
import { go } from '../../core/router.js';
import { can, visibleBookings } from '../../domain/auth.js';
import { computeAmounts, customerOf, isDead } from '../../domain/bookings.js';
import { emptyState } from '../../ui/kit.js';
import { bookingRow } from './row.js';
import { onSeg, seg } from '../../ui/seg.js';

const FILTERS = [
  ['upcoming', 'Upcoming'], ['today', 'Today'], ['editing', 'Editing'], ['unpaid', 'Unpaid'],
  ['month', 'This month'], ['done', 'Delivered'], ['cancelled', 'Cancelled'], ['all', 'All'],
];

export function bookingsList(ctx) {
  const f = ctx.query.f || 'upcoming';
  const q = (ctx.query.q || '').toLowerCase();
  const today = todayStr();
  ctx.title(can('bookings.view_all') ? 'Bookings' : 'My shoots', { actions: can('bookings.create') ? `<a class="btn btn-primary btn-sm" href="#/bookings/new">＋ New</a>` : '' });
  const test = {
    upcoming: (b) => b.date >= today && !['cancelled', 'noshow', 'delivered'].includes(b.status),
    today: (b) => b.date === today,
    editing: (b) => b.status === 'shot' || b.status === 'editing',
    unpaid: (b) => !isDead(b) && computeAmounts(b).balance > 0.5,
    month: (b) => monthKey(b.date) === monthKey(today) && b.status !== 'cancelled',
    done: (b) => b.status === 'delivered',
    cancelled: isDead,
    all: () => true,
  }[f] || (() => true);
  let list = visibleBookings().filter(test);
  if (q) list = list.filter((b) => {
    const c = customerOf(b) || {};
    return [b.no, c.name, c.phone, c.babyName, b.pkgName].join(' ').toLowerCase().includes(q);
  });
  const asc = ['upcoming', 'today', 'editing'].includes(f);
  list.sort((a, b) => (asc ? 1 : -1) * (a.date + a.start).localeCompare(b.date + b.start));

  // group by date
  let html = '', last = '';
  for (const b of list.slice(0, 300)) {
    if (b.date !== last) { html += `<div class="section-title" style="padding:12px 16px 4px">${esc(fmtDate(b.date))}</div>`; last = b.date; }
    html += bookingRow(b);
  }

  ctx.el.innerHTML = `<div class="stack">
    <div class="search"><input type="search" placeholder="Search name, phone, baby, booking no…" value="${esc(ctx.query.q || '')}" data-q></div>
    ${seg('f', FILTERS.filter(([k]) => k !== 'unpaid' || can('amounts.view')), f)}
    <div class="card card-flush"><div class="list">${html || emptyState('📸', 'No bookings here', f === 'upcoming' ? (can('bookings.view_all') ? 'New bookings will show up here.' : 'Shoots assigned to you will show up here.') : '', can('bookings.create') ? '<a class="btn btn-primary" href="#/bookings/new">＋ New booking</a>' : '')}</div></div>
    ${list.length > 300 ? '<p class="muted">Showing first 300 – use search to narrow down.</p>' : ''}
  </div>`;
  onSeg(ctx.el, 'f', (v) => go(`bookings?f=${v}${q ? '&q=' + encodeURIComponent(q) : ''}`, { replace: true }));
  const input = ctx.el.querySelector('[data-q]');
  let t;
  input.oninput = () => { clearTimeout(t); t = setTimeout(() => go(`bookings?f=${f}&q=${encodeURIComponent(input.value)}`, { replace: true }), 300); };
  if (q) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
}
