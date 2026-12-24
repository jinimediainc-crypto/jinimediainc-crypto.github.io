import { addDays, todayStr } from '../core/dates.js';
import { round2, sum } from '../core/format.js';
import { db, get, remove, upsert } from '../core/store.js';

// Group -> nature: A asset, L liability, I income, E expense
export const GROUPS = {
  'Capital Account': 'L',
  'Loans (Liability)': 'L',
  'Current Liabilities': 'L',
  'Duties & Taxes': 'L',
  'Sundry Creditors': 'L',
  'Fixed Assets': 'A',
  'Current Assets': 'A',
  'Bank Accounts': 'A',
  'Cash-in-Hand': 'A',
  'Sundry Debtors': 'A',
  'Sales Accounts': 'I',
  'Direct Incomes': 'I',
  'Indirect Incomes': 'I',
  'Direct Expenses': 'E',
  'Indirect Expenses': 'E',
  'Purchase Accounts': 'E',
};
export const NATURE_LABEL = { A: 'Assets', L: 'Liabilities', I: 'Income', E: 'Expenses' };

export const VOUCHER_TYPES = {
  Contra: { key: 'F4', desc: 'Cash ⇄ Bank/UPI transfer' },
  Payment: { key: 'F5', desc: 'Money paid out (expenses, salary, refunds)' },
  Receipt: { key: 'F6', desc: 'Money received (customer payments)' },
  Journal: { key: 'F7', desc: 'Adjustments, non-cash entries' },
  Sales: { key: 'F8', desc: 'Invoice raised to a customer' },
};

const DEFAULT_LEDGERS = [
  { key: 'cash', name: 'Cash', group: 'Cash-in-Hand' },
  { key: 'upi', name: 'UPI (GPay / PhonePe / Paytm)', group: 'Bank Accounts' },
  { key: 'bank', name: 'Bank Account', group: 'Bank Accounts' },
  { key: 'sales', name: 'Photography Sales', group: 'Sales Accounts' },
  { key: 'addons', name: 'Albums, Frames & Prints Sales', group: 'Sales Accounts' },
  { key: 'pkgsales', name: 'Prepaid Package Sales', group: 'Sales Accounts' },
  { key: 'gst', name: 'Output GST', group: 'Duties & Taxes' },
  { key: 'discount', name: 'Discount Allowed', group: 'Indirect Expenses' },
  { key: 'salary', name: 'Salaries & Wages', group: 'Indirect Expenses' },
  { key: 'rent', name: 'Studio Rent', group: 'Indirect Expenses' },
  { key: 'electricity', name: 'Electricity & Internet', group: 'Indirect Expenses' },
  { key: 'marketing', name: 'Marketing & Ads', group: 'Indirect Expenses' },
  { key: 'misc', name: 'Miscellaneous Expenses', group: 'Indirect Expenses' },
  { key: 'props', name: 'Props & Costumes', group: 'Direct Expenses' },
  { key: 'printing', name: 'Printing & Lab Charges', group: 'Direct Expenses' },
  { key: 'equipment', name: 'Camera & Equipment', group: 'Fixed Assets' },
  { key: 'capital', name: "Owner's Capital", group: 'Capital Account' },
  { key: 'drawings', name: "Owner's Drawings", group: 'Capital Account' },
];

export function ensureLedgers() {
  for (const d of DEFAULT_LEDGERS) {
    if (!db.ledgers.some((l) => l.key === d.key)) upsert('ledgers', { ...d, opening: 0, system: true });
  }
}

export function L(key) {
  let l = db.ledgers.find((x) => x.key === key);
  if (!l) { ensureLedgers(); l = db.ledgers.find((x) => x.key === key); }
  return l.id;
}

export const ledgerName = (id) => get('ledgers', id)?.name || '(deleted ledger)';
export const natureOf = (ledger) => GROUPS[ledger?.group] || 'A';

export function customerLedger(customerId) {
  const c = get('customers', customerId);
  let l = db.ledgers.find((x) => x.customerId === customerId);
  const name = c ? `${c.name}${c.phone ? ` (${String(c.phone).slice(-4)})` : ''}` : 'Customer';
  if (!l) l = upsert('ledgers', { name, group: 'Sundry Debtors', opening: 0, customerId });
  else if (c && l.name !== name) { l.name = name; upsert('ledgers', l); }
  return l.id;
}

export function staffAdvanceLedger(staffId) {
  const s = get('staff', staffId);
  let l = db.ledgers.find((x) => x.staffId === staffId);
  if (!l) l = upsert('ledgers', { name: `Advance – ${s?.name || 'Staff'}`, group: 'Current Assets', opening: 0, staffId });
  return l.id;
}

export const PAY_MODES = [['cash', 'Cash'], ['upi', 'UPI'], ['bank', 'Bank / Card']];
export const modeLedger = (mode) => L(mode === 'upi' ? 'upi' : mode === 'bank' ? 'bank' : 'cash');
export const modeLabel = (mode) => (PAY_MODES.find((m) => m[0] === mode) || ['cash', 'Cash'])[1];

function nextVoucherNo(type) {
  const nums = db.vouchers.filter((v) => v.type === type).map((v) => v.no || 0);
  return (nums.length ? Math.max(...nums) : 0) + 1;
}

export function voucherTotal(v) { return sum(v.lines, (l) => l.dr); }
/** Amount billed by a Sales voucher: its debits minus the "Discount Allowed" debit. */
export const salesTotal = (v) => round2(voucherTotal(v) - sum(v.lines.filter((l) => l.ledgerId === L('discount')), (l) => l.dr));
/** Sales voucher lines: Dr the party with the total, Cr each sales ledger (by key), Dr discount, Cr GST. */
export function salesLines(partyLedgerId, { total, credits, discount = 0, gst = 0 }) {
  const lines = [{ ledgerId: partyLedgerId, dr: total }];
  for (const [key, amt] of Object.entries(credits)) if (amt) lines.push({ ledgerId: L(key), cr: amt });
  if (discount) lines.push({ ledgerId: L('discount'), dr: discount });
  if (gst) lines.push({ ledgerId: L('gst'), cr: gst });
  return lines;
}

export function postVoucher(v) {
  const lines = (v.lines || [])
    .map((l) => ({ ledgerId: l.ledgerId, dr: round2(Number(l.dr) || 0), cr: round2(Number(l.cr) || 0) }))
    .filter((l) => l.ledgerId && (l.dr || l.cr));
  const dr = sum(lines, (l) => l.dr);
  const cr = sum(lines, (l) => l.cr);
  if (!lines.length || dr === 0) throw new Error('Voucher needs an amount');
  if (dr !== cr) throw new Error(`Debit (${dr}) and Credit (${cr}) must match`);
  const existing = v.id ? get('vouchers', v.id) : null;
  const out = {
    ...existing,
    ...v,
    lines,
    date: v.date || todayStr(),
    no: existing && existing.type === v.type ? existing.no : (v.no || nextVoucherNo(v.type)),
  };
  return upsert('vouchers', out);
}

export function removeVoucher(id) { if (id) remove('vouchers', id); }

// Main "other side" ledger names for display (Tally "Particulars").
export function particulars(v, forLedgerId = null) {
  const others = v.lines.filter((l) => l.ledgerId !== forLedgerId);
  const pick = forLedgerId ? others : v.lines.filter((l) => (v.type === 'Receipt' || v.type === 'Sales' ? l.cr : l.dr));
  const names = [...new Set((pick.length ? pick : others).map((l) => ledgerName(l.ledgerId)))];
  return names.join(', ');
}

// ---------- balances & reports ----------
function inRange(date, from, to) { return (!from || date >= from) && (!to || date <= to); }

// Balance: positive = Debit, negative = Credit
export function ledgerBalance(ledgerId, { from = null, to = null, includeOpening = true } = {}) {
  const l = get('ledgers', ledgerId);
  let bal = includeOpening && !from ? openingSigned(l) : 0;
  if (includeOpening && from) bal = openingSigned(l) + movement(ledgerId, null, prevDay(from));
  return round2(bal + movement(ledgerId, from, to));
}

const prevDay = (d) => addDays(d, -1);

function openingSigned(l) {
  if (!l || !l.opening) return 0;
  return (l.openingType === 'Cr' ? -1 : 1) * Number(l.opening);
}

function movement(ledgerId, from, to) {
  let s = 0;
  for (const v of db.vouchers) {
    if (!inRange(v.date, from, to)) continue;
    for (const ln of v.lines) if (ln.ledgerId === ledgerId) s += (ln.dr || 0) - (ln.cr || 0);
  }
  return s;
}

export function ledgerStatement(ledgerId, from, to) {
  const opening = ledgerBalance(ledgerId, { to: prevDay(from) });
  let running = opening;
  const rows = db.vouchers
    .filter((v) => inRange(v.date, from, to) && v.lines.some((l) => l.ledgerId === ledgerId))
    .sort((a, b) => (a.date + a.createdAt).localeCompare(b.date + b.createdAt))
    .map((v) => {
      const dr = sum(v.lines.filter((l) => l.ledgerId === ledgerId), (l) => l.dr);
      const cr = sum(v.lines.filter((l) => l.ledgerId === ledgerId), (l) => l.cr);
      running = round2(running + dr - cr);
      return { v, dr, cr, running };
    });
  return { opening, rows, closing: running };
}

export function trialBalance(asOf = todayStr()) {
  const rows = db.ledgers.map((l) => ({ l, bal: ledgerBalance(l.id, { to: asOf }) })).filter((r) => r.bal !== 0);
  const dr = sum(rows.filter((r) => r.bal > 0), (r) => r.bal);
  const cr = sum(rows.filter((r) => r.bal < 0), (r) => -r.bal);
  rows.sort((a, b) => a.l.group.localeCompare(b.l.group) || a.l.name.localeCompare(b.l.name));
  return { rows, dr, cr };
}

export function profitLoss(from, to) {
  const income = [], expense = [];
  for (const l of db.ledgers) {
    const n = natureOf(l);
    if (n !== 'I' && n !== 'E') continue;
    const m = round2(movement(l.id, from, to));
    if (!m) continue;
    if (n === 'I') income.push({ l, amt: -m }); else expense.push({ l, amt: m });
  }
  const ti = sum(income, (r) => r.amt);
  const te = sum(expense, (r) => r.amt);
  return { income, expense, totalIncome: ti, totalExpense: te, net: round2(ti - te) };
}

export function balanceSheet(asOf = todayStr()) {
  const assets = [], liabilities = [];
  for (const l of db.ledgers) {
    const n = natureOf(l);
    if (n !== 'A' && n !== 'L') continue;
    const bal = ledgerBalance(l.id, { to: asOf });
    if (!bal) continue;
    if (n === 'A') assets.push({ l, amt: bal }); else liabilities.push({ l, amt: -bal });
  }
  const pl = profitLoss(null, asOf).net;
  const ta = sum(assets, (r) => r.amt);
  const tl = round2(sum(liabilities, (r) => r.amt) + pl);
  return { assets, liabilities, profit: pl, totalAssets: ta, totalLiabilities: tl, diff: round2(ta - tl) };
}

// Positive bal = customer owes us; negative = advance received for a future shoot.
export function receivables(asOf = todayStr()) {
  return db.ledgers
    .filter((l) => l.group === 'Sundry Debtors')
    .map((l) => ({ l, bal: ledgerBalance(l.id, { to: asOf }) }))
    .filter((r) => Math.abs(r.bal) >= 0.5)
    .sort((a, b) => b.bal - a.bal);
}

export function cashBankSummary() {
  return db.ledgers
    .filter((l) => l.group === 'Cash-in-Hand' || l.group === 'Bank Accounts')
    .map((l) => ({ l, bal: ledgerBalance(l.id, { to: todayStr() }) }));
}


// Money actually received from customers (Receipt vouchers crediting a customer ledger).
export function customerCollections(from, to) {
  const debtors = new Set(db.ledgers.filter((l) => l.group === 'Sundry Debtors').map((l) => l.id));
  const lines = db.vouchers.filter((v) => v.type === 'Receipt' && inRange(v.date, from, to)).flatMap((v) => v.lines);
  return sum(lines, (ln) => (debtors.has(ln.ledgerId) ? ln.cr : 0));
}
