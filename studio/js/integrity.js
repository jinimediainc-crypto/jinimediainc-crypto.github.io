// Data health check: every record must point at records that exist, and every money record must
// match its accounting entry. Finds broken links and mismatches and repairs the ones that are
// safe to repair automatically (re-posting a voucher from its source, removing orphans, numbering).
import { db, get, upsert, remove } from './store.js';
import { fmtMoney } from './util.js';
import { computeAmounts, syncSalesVoucher } from './bookings.js';
import { voucherTotal, postVoucher, modeLedger, customerLedger, L } from './accounts.js';
import { docAmounts, repostDoc } from './documents.js';
import { nextDocNo } from './docnum.js';
import { planState } from './plans.js';

const DEAD = ['cancelled', 'noshow'];
const off = (a, b) => Math.abs(Number(a) - Number(b)) > 0.005;
// Amount billed by a Sales voucher = its debits minus the "Discount Allowed" debit.
const saleTotal = (v) => voucherTotal(v) - v.lines.filter((l) => l.ledgerId === L('discount')).reduce((s, l) => s + (Number(l.dr) || 0), 0);

function repostReceipt(src, p, ref) {
  const v = postVoucher({
    id: p.voucherId && get('vouchers', p.voucherId) ? p.voucherId : undefined,
    type: 'Receipt', date: p.date,
    narration: `${p.receiptNo ? p.receiptNo + ' · ' : ''}${src.no} payment${p.ref ? ` · Ref ${p.ref}` : ''}`,
    lines: [{ ledgerId: modeLedger(p.mode), dr: p.amount }, { ledgerId: customerLedger(src.customerId), cr: p.amount }],
    ref: { ...ref, paymentId: p.id }, auto: true,
  });
  p.voucherId = v.id;
}

// Give every payment a receipt number, in date order (payments made before receipts existed).
export function assignMissingReceiptNos() {
  const missing = [];
  db.bookings.forEach((b) => (b.payments || []).forEach((p) => !p.receiptNo && missing.push({ p, src: b, coll: 'bookings' })));
  db.docs.forEach((d) => (d.payments || []).forEach((p) => !p.receiptNo && missing.push({ p, src: d, coll: 'docs' })));
  missing.sort((a, b) => (a.p.date || '').localeCompare(b.p.date || ''));
  const touched = new Map();
  for (const m of missing) { m.p.receiptNo = nextDocNo('receipt', m.p.date); touched.set(m.src, m.coll); }
  for (const [src, coll] of touched) upsert(coll, src);
  return missing.length;
}

export function checkData() {
  const issues = [];
  const add = (level, area, text, fix = null, href = '') => issues.push({ level, area, text, fix, href });
  const has = (coll) => { const s = new Set(db[coll].map((x) => x.id)); return (id) => s.has(id); };
  const isCust = has('customers'), isStaff = has('staff'), isPlan = has('plans'), isDoc = has('docs'), isBooking = has('bookings'), isLedger = has('ledgers');
  const V = new Map(db.vouchers.map((v) => [v.id, v]));
  const usedVoucher = new Set();
  let payments = 0, noReceipt = 0;

  // ----- bookings -----
  const nos = new Map();
  for (const b of db.bookings) {
    const href = `#/booking/${b.id}`;
    if (!isCust(b.customerId)) add('error', 'Bookings', `${b.no}: its customer record is missing`, null, href);
    const gone = (b.staffIds || []).filter((id) => !isStaff(id));
    if (gone.length) add('warn', 'Bookings', `${b.no}: assigned to ${gone.length} removed staff member(s)`, () => { b.staffIds = b.staffIds.filter(isStaff); upsert('bookings', b); }, href);
    if (b.planId && !isPlan(b.planId)) add('warn', 'Packages', `${b.no}: its prepaid package no longer exists`, () => { b.planId = null; upsert('bookings', b); }, href);
    else if (b.planId && get('plans', b.planId).customerId !== b.customerId) add('error', 'Packages', `${b.no}: uses a prepaid package of a different customer`, null, href);
    if (nos.has(b.no)) add('warn', 'Bookings', `Booking number ${b.no} is used twice`, null, href);
    nos.set(b.no, b.id);
    const a = computeAmounts(b);
    const dead = DEAD.includes(b.status) || a.total <= 0;
    const v = b.salesVoucherId && V.get(b.salesVoucherId);
    if (v) usedVoucher.add(v.id);
    if (!dead && (!v || off(saleTotal(v), a.total))) add('error', 'Accounts', `${b.no}: Sales entry ${v ? `is ${fmtMoney(saleTotal(v))} but the booking total is ${fmtMoney(a.total)}` : 'is missing'}`, () => { syncSalesVoucher(b); upsert('bookings', b); }, href);
    if (dead && v) add('warn', 'Accounts', `${b.no}: ${b.status === 'noshow' ? 'no-show' : b.status} booking still has a Sales entry`, () => { syncSalesVoucher(b); upsert('bookings', b); }, href);
    for (const p of b.payments || []) {
      payments++;
      if (!p.receiptNo) noReceipt++;
      const pv = p.voucherId && V.get(p.voucherId);
      if (pv) usedVoucher.add(pv.id);
      if (!pv || off(voucherTotal(pv), p.amount)) add('error', 'Accounts', `${b.no}: payment of ${fmtMoney(p.amount)} on ${p.date} has ${pv ? 'a different amount in its' : 'no'} Receipt entry`, () => { repostReceipt(b, p, { bookingId: b.id }); upsert('bookings', b); }, href);
    }
  }

  // ----- documents -----
  for (const d of db.docs) {
    const href = `#/doc/${d.id}`;
    if (d.customerId && !isCust(d.customerId)) add('error', 'Documents', `${d.no}: its customer record is missing`, null, href);
    if (d.bookingId && !isBooking(d.bookingId)) add('warn', 'Documents', `${d.no}: linked booking was deleted`, () => { d.bookingId = null; if (d.status === 'converted') d.status = 'accepted'; upsert('docs', d); }, href);
    if (d.planId && !isPlan(d.planId)) add('warn', 'Documents', `${d.no}: linked prepaid package no longer exists`, null, href);
    if (d.type !== 'estimate') {
      const a = docAmounts(d);
      const v = d.voucherId && V.get(d.voucherId);
      if (v) usedVoucher.add(v.id);
      const should = d.status !== 'cancelled' && a.total > 0;
      if (should && (!v || off(saleTotal(v), a.total))) add('error', 'Accounts', `${d.no}: Sales entry ${v ? `is ${fmtMoney(saleTotal(v))} but the document total is ${fmtMoney(a.total)}` : 'is missing'}`, () => repostDoc(d), href);
      if (!should && v) add('warn', 'Accounts', `${d.no}: cancelled document still has a Sales entry`, () => repostDoc(d), href);
    }
    for (const p of d.payments || []) {
      payments++;
      if (!p.receiptNo) noReceipt++;
      const pv = p.voucherId && V.get(p.voucherId);
      if (pv) usedVoucher.add(pv.id);
      if (!pv || off(voucherTotal(pv), p.amount)) add('error', 'Accounts', `${d.no}: payment of ${fmtMoney(p.amount)} has ${pv ? 'a different amount in its' : 'no'} Receipt entry`, () => { repostReceipt(d, p, { docId: d.id }); upsert('docs', d); }, href);
    }
  }
  if (noReceipt) add('info', 'Documents', `${noReceipt} payment(s) have no receipt number yet`, () => assignMissingReceiptNos());

  // ----- prepaid packages -----
  for (const p of db.plans) {
    const href = `#/customer/${p.customerId}?tab=packages`;
    if (!isCust(p.customerId)) add('error', 'Packages', `Prepaid “${p.name}”: its customer record is missing`, null);
    if (p.docId && !isDoc(p.docId)) add('warn', 'Packages', `Prepaid “${p.name}”: its invoice is missing`, null, href);
    const s = planState(p);
    if (s.over) add('warn', 'Packages', `Prepaid “${p.name}”: ${s.used} sessions booked but only ${p.sessions} included`, null, href);
  }

  // ----- vouchers -----
  for (const v of db.vouchers) {
    const dr = v.lines.reduce((s, l) => s + (Number(l.dr) || 0), 0);
    const cr = v.lines.reduce((s, l) => s + (Number(l.cr) || 0), 0);
    if (off(dr, cr)) add('error', 'Accounts', `${v.type} voucher #${v.no} (${v.date}) does not balance: Dr ${fmtMoney(dr)} ≠ Cr ${fmtMoney(cr)}`);
    if (v.lines.some((l) => !isLedger(l.ledgerId))) add('error', 'Accounts', `${v.type} voucher #${v.no} (${v.date}) uses a deleted ledger`);
    const r = v.ref || {};
    if (v.auto && (r.bookingId || r.docId) && !usedVoucher.has(v.id)) {
      const srcGone = r.bookingId ? !isBooking(r.bookingId) : !isDoc(r.docId);
      add('warn', 'Accounts', `${v.type} voucher #${v.no} (${v.date}, ${fmtMoney(voucherTotal(v))}) ${srcGone ? 'belongs to a deleted record' : 'is a leftover duplicate'}`, () => remove('vouchers', v.id));
    }
  }

  // ----- ledgers, HR, messages -----
  for (const l of db.ledgers) {
    if (l.customerId && !isCust(l.customerId)) {
      const used = db.vouchers.some((v) => v.lines.some((x) => x.ledgerId === l.id));
      add(used ? 'error' : 'info', 'Accounts', `Ledger “${l.name}” belongs to a deleted customer${used ? ' but still has entries' : ''}`, used ? null : () => remove('ledgers', l.id), `#/accounts/ledger/${l.id}`);
    }
  }
  for (const x of db.leaves) if (!isStaff(x.staffId)) add('warn', 'HR', `A leave record (${x.from}) belongs to a removed staff member`, () => remove('leaves', x.id));
  for (const x of db.payroll) if (!isStaff(x.staffId)) add('warn', 'HR', `A payslip (${x.month}) belongs to a removed staff member`);
  for (const m of db.outbox) if (m.status === 'pending' && m.bookingId && !isBooking(m.bookingId)) add('info', 'Messages', `A queued message is for a deleted booking`, () => upsert('outbox', { ...m, status: 'skipped', error: 'Booking deleted' }));

  const counts = { customers: db.customers.length, bookings: db.bookings.length, payments, documents: db.docs.length, packages: db.plans.length, vouchers: db.vouchers.length };
  return { issues, counts, errors: issues.filter((i) => i.level === 'error').length, fixable: issues.filter((i) => i.fix).length };
}

export function fixAll() {
  let fixed = 0;
  // receipt numbers first (one combined fix), then the rest; re-check between passes because fixes interact
  for (let pass = 0; pass < 3; pass++) {
    const { issues } = checkData();
    const todo = issues.filter((i) => i.fix);
    if (!todo.length) break;
    for (const i of todo) { try { i.fix(); fixed++; } catch (e) { console.warn('fix failed', i.text, e); } }
  }
  return fixed;
}
