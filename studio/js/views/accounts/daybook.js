import { fmtDateShort } from '../../core/dates.js';
import { download, esc } from '../../core/dom.js';
import { csv } from '../../core/encode.js';
import { fmtMoney, sum } from '../../core/format.js';
import { go } from '../../core/router.js';
import { db, get } from '../../core/store.js';
import { ledgerName, particulars, VOUCHER_TYPES, voucherTotal } from '../../domain/accounts.js';
import { emptyState } from '../../ui/kit.js';
import { getRange, rangeBar, shortcuts, wireRange } from './parts.js';
import { voucherView } from './vouchers.js';
import { onSeg, seg } from '../../ui/seg.js';

export function voucherTable(list, { ledgerId = null } = {}) {
  return `<div class="table-wrap"><table class="table"><thead><tr><th>Date</th><th>Particulars</th><th>Type</th><th class="num">No</th><th class="num">Amount</th></tr></thead><tbody>
    ${list.map((v) => `<tr class="click" data-vid="${v.id}"><td class="nowrap">${esc(fmtDateShort(v.date))}</td><td>${esc(particulars(v, ledgerId))}${v.narration ? `<div class="muted">${esc(v.narration)}</div>` : ''}</td><td>${esc(v.type)}${v.auto ? ' <span class="badge">auto</span>' : ''}</td><td class="num">${v.no}</td><td class="num">${fmtMoney(voucherTotal(v))}</td></tr>`).join('')}
  </tbody></table></div>`;
}
export function wireVoucherRows(el) {
  el.querySelectorAll('[data-vid]').forEach((tr) => (tr.onclick = () => voucherView(get('vouchers', tr.dataset.vid))));
}

// ---------- day book ----------
export function dayBook(ctx) {
  const { from, to } = getRange(ctx);
  const type = ctx.query.type || '';
  const actions = ctx.title('Day Book', { back: true, actions: `<button class="btn btn-sm btn-ghost" data-csv>⬇ CSV</button>` });
  const list = db.vouchers.filter((v) => v.date >= from && v.date <= to && (!type || v.type === type)).sort((a, b) => (a.date + a.createdAt).localeCompare(b.date + b.createdAt));
  const totals = Object.keys(VOUCHER_TYPES).map((t) => [t, sum(list.filter((v) => v.type === t), voucherTotal)]).filter((x) => x[1]);
  ctx.el.innerHTML = `<div class="stack">${rangeBar('accounts/daybook', from, to)}
    ${seg('type', [['', 'All'], ...Object.keys(VOUCHER_TYPES).map((t) => [t, t])], type)}
    <div class="row-wrap">${totals.map(([t, a]) => `<span class="badge">${t}: ${fmtMoney(a)}</span>`).join('')}</div>
    <div class="card card-flush">${list.length ? voucherTable(list) : emptyState('📖', 'No vouchers in this period')}</div></div>`;
  wireRange(ctx);
  wireVoucherRows(ctx.el);
  onSeg(ctx.el, 'type', (v) => go(`accounts/daybook?from=${from}&to=${to}&type=${v}`, { replace: true }));
  actions.querySelector('[data-csv]').onclick = () => {
    const rows = [['Date', 'Voucher Type', 'Voucher No', 'Ledger', 'Debit', 'Credit', 'Narration']];
    list.forEach((v) => v.lines.forEach((l) => rows.push([v.date, v.type, v.no, ledgerName(l.ledgerId), l.dr || '', l.cr || '', v.narration || ''])));
    download(`daybook_${from}_${to}.csv`, csv(rows), 'text/csv');
  };
  return shortcuts(ctx);
}
