import { addMonths, monthEnd, monthKey, monthStart, todayStr } from '../../core/dates.js';
import { esc } from '../../core/dom.js';
import { fmtMoney } from '../../core/format.js';
import { go } from '../../core/router.js';
import { can } from '../../domain/auth.js';
import { voucherSheet } from './vouchers.js';
import { onSeg, seg } from '../../ui/seg.js';

export const drcr = (bal) => (Math.abs(bal) < 0.005 ? fmtMoney(0) : `${fmtMoney(Math.abs(bal))} ${bal > 0 ? 'Dr' : 'Cr'}`);
export const isCashBank = (l) => l.group === 'Cash-in-Hand' || l.group === 'Bank Accounts';

export function fy(date = todayStr()) {
  const [y, m] = date.split('-').map(Number);
  const s = m >= 4 ? y : y - 1;
  return { from: `${s}-04-01`, to: `${s + 1}-03-31` };
}

export function rangeBar(path, from, to) {
  const ym = monthKey(todayStr());
  const lm = addMonths(`${ym}-01`, -1).slice(0, 7);
  const f = fy();
  const presets = [['This month', monthStart(ym), monthEnd(ym)], ['Last month', monthStart(lm), monthEnd(lm)], ['This FY', f.from, f.to]];
  return `<div class="row-wrap" data-range="${esc(path)}">
    ${seg('range', presets.map(([l, a, b]) => [`${a}|${b}`, l]), `${from}|${to}`)}
    <input type="date" name="from" value="${esc(from)}" style="max-width:160px"> <span class="muted">to</span> <input type="date" name="to" value="${esc(to)}" style="max-width:160px">
  </div>`;
}
export function wireRange(ctx) {
  const bar = ctx.el.querySelector('[data-range]');
  if (!bar) return;
  const path = bar.dataset.range;
  const nav = (a, b) => go(`${path}?from=${a}&to=${b}`, { replace: true });
  onSeg(bar, 'range', (v) => nav(...v.split('|')));
  bar.querySelectorAll('input').forEach((i) => (i.onchange = () => nav(bar.querySelector('[name=from]').value, bar.querySelector('[name=to]').value)));
}
export function getRange(ctx) {
  const ym = monthKey(todayStr());
  return { from: ctx.query.from || monthStart(ym), to: ctx.query.to || monthEnd(ym) };
}

export function shortcuts(ctx) {
  const onKey = (e) => {
    if (document.querySelector('.sheet-wrap')) return;
    const map = { F4: 'Contra', F5: 'Payment', F6: 'Receipt', F7: 'Journal', F8: 'Sales' };
    if (map[e.key] && can('accounts.edit')) { e.preventDefault(); voucherSheet(map[e.key]); }
  };
  document.addEventListener('keydown', onKey);
  return () => document.removeEventListener('keydown', onKey);
}
