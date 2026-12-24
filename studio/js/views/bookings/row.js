import { fmtTime, relDay } from '../../core/dates.js';
import { esc } from '../../core/dom.js';
import { fmtMoney } from '../../core/format.js';
import { can } from '../../domain/auth.js';
import { computeAmounts, customerOf, payStatus } from '../../domain/bookings.js';
import { statusBadge } from '../../ui/kit.js';

export function bookingRow(b, { showDate = false } = {}) {
  const c = customerOf(b) || {};
  const a = computeAmounts(b);
  const who = [c.name, c.babyName && `👶 ${c.babyName}`].filter(Boolean).join(' · ');
  return `<a class="item" href="#/booking/${b.id}">
    <div class="time-box">${showDate ? `<small>${esc(relDay(b.date))}</small>` : ''}${esc(fmtTime(b.start).replace(' ', '\u00a0'))}</div>
    <div class="item-main"><b>${esc(who || 'Customer')}</b><div class="item-sub">${esc(b.pkgName)}${b.seriesTotal > 1 ? ` · ${b.seriesIndex}/${b.seriesTotal}` : ''} · ${esc(b.no)}</div></div>
    <div class="item-side">${statusBadge(b.status)}${can('amounts.view') ? `<span class="muted">${a.balance > 0.5 ? `Bal ${fmtMoney(a.balance)}` : payStatus(b).label}</span>` : ''}</div>
  </a>`;
}
