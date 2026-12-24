// Document numbers: PREFIX/FY/0001, one running series per document type and Indian financial
// year (April–March). Numbers are never reused, even if a document is cancelled (GST rule).
import { db, saveSettings } from './store.js';
import { todayStr } from './util.js';

export const DOC_PREFIX = { estimate: 'EST', invoice: 'INV', cashmemo: 'CM', receipt: 'RCT' };

export function fyOf(date = todayStr()) {
  const [y, m] = String(date).split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}
export const docPrefix = (type) => (db.settings.docPrefix || {})[type] || DOC_PREFIX[type];

export function nextDocNo(type, date = todayStr()) {
  const fy = fyOf(date);
  const key = `${type}:${fy}`;
  const seq = { ...(db.settings.docSeq || {}) };
  const prefix = docPrefix(type);
  // never go below a number already in the data (e.g. after restoring an older backup)
  const used = usedNumbers(type, `${prefix}/${fy}/`);
  const n = Math.max(seq[key] || 0, used) + 1;
  seq[key] = n;
  saveSettings({ docSeq: seq });
  return `${prefix}/${fy}/${String(n).padStart(4, '0')}`;
}

function usedNumbers(type, head) {
  let max = 0;
  const see = (no) => { if (no && String(no).startsWith(head)) max = Math.max(max, parseInt(String(no).slice(head.length), 10) || 0); };
  if (type === 'receipt') {
    db.bookings.forEach((b) => (b.payments || []).forEach((p) => see(p.receiptNo)));
    db.docs.forEach((d) => (d.payments || []).forEach((p) => see(p.receiptNo)));
  } else if (type === 'invoice') {
    db.bookings.forEach((b) => see(b.invoiceNo));
    db.docs.forEach((d) => d.type === 'invoice' && see(d.no));
  } else db.docs.forEach((d) => d.type === type && see(d.no));
  return max;
}
