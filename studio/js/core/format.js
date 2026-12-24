import { db } from './store.js';

// ---------- money ----------
let _nf = null, _nfCur = '';
export function fmtMoney(n) {
  const cur = db.settings.currency || 'INR';
  if (!_nf || _nfCur !== cur) {
    _nf = new Intl.NumberFormat('en-IN', { style: 'currency', currency: cur, maximumFractionDigits: 2, minimumFractionDigits: 0 });
    _nfCur = cur;
  }
  return _nf.format(Math.round((Number(n) || 0) * 100) / 100);
}
export const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
export const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
/** Sum of fn(item) over a list – the one place for money totals. */
export const sum = (list, fn = (x) => x) => round2((list || []).reduce((s, x) => s + (Number(fn(x)) || 0), 0));

// ---------- text ----------
/** "Priya Mehta" → "PM" (plain text; escape before putting into HTML). */
export const initials = (name) => String(name || '?').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
