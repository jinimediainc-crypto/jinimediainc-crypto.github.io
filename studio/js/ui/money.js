// Label / amount rows for the .summary-box grid – the one renderer for every money summary.
import { esc } from '../core/dom.js';
import { fmtMoney } from '../core/format.js';

/**
 * rows: [label, amount, opts] – falsy rows are skipped. amount null leaves the value cell empty.
 * opts: { neg: shows "− ", total: bold rule above, strong, cls: extra class on the value }
 */
export function moneyRows(rows) {
  return rows.filter(Boolean).map(([label, amount, o = {}]) => {
    const value = amount === null ? '' : `${o.neg ? '− ' : ''}${fmtMoney(amount)}`;
    const cls = [o.total && 'total', o.strong && 'strong'].filter(Boolean).join(' ');
    return `<span${cls ? ` class="${cls}"` : ''}>${esc(label)}</span><span class="num${cls ? ' ' + cls : ''}${o.cls ? ' ' + o.cls : ''}">${value}</span>`;
  }).join('');
}
export const summaryBox = (rows, cls = '') => `<div class="summary-box${cls ? ' ' + cls : ''}">${moneyRows(rows)}</div>`;

/** Discount and GST lines of any amounts object ({ discount, gst, gstRate }). */
export const taxRows = (a) => [a.discount && ['Discount', a.discount, { neg: true }], a.gst && [`GST ${a.gstRate}%`, a.gst]];
/** Total / paid / balance of any amounts object. */
export const settlementRows = (a) => [['Total', a.total], ['Paid', a.paid, { cls: 'ok' }], ['Balance', a.balance, { strong: true, cls: a.balance > 0.5 ? 'danger-t' : '' }]];
