// Business documents linked to the books (Tally style):
//   Estimate / quotation  – no accounting entry; converts into a booking or an invoice
//   Invoice               – Sales voucher: Dr customer, Cr sales ledgers (+ Output GST); payments post Receipts
//   Cash memo             – counter sale paid on the spot: Sales voucher Dr Cash/UPI/Bank, Cr sales ledgers
//   Receipt               – every payment (booking or invoice) gets a numbered receipt; the Receipt voucher is
//                           posted by the payment itself
// A booking's invoice is a view of the booking and its existing Sales voucher (no second entry).
import { db, get, upsert, remove, uid } from './store.js';
import { round2, num, todayStr, addDays } from './util.js';
import { L, customerLedger, modeLedger, postVoucher, removeVoucher, modeLabel } from './accounts.js';
import { computeAmounts, customerOf } from './bookings.js';
import { nextDocNo } from './docnum.js';
import { need, audit } from './auth.js';

export const DOC_TYPES = {
  estimate: { label: 'Estimate', plural: 'Estimates', icon: '📝', title: 'ESTIMATE / QUOTATION' },
  invoice: { label: 'Invoice', plural: 'Invoices', icon: '🧾', title: 'INVOICE' },
  cashmemo: { label: 'Cash memo', plural: 'Cash memos', icon: '💵', title: 'CASH MEMO' },
  receipt: { label: 'Receipt', plural: 'Receipts', icon: '✅', title: 'PAYMENT RECEIPT' },
};
export const ITEM_KINDS = {
  photo: { label: 'Photography', ledger: 'sales' },
  product: { label: 'Album / frame / prints', ledger: 'addons' },
  package: { label: 'Prepaid package', ledger: 'pkgsales' },
  service: { label: 'Other service', ledger: 'sales' },
};
export const ESTIMATE_STATUS = {
  draft: ['Draft', ''], sent: ['Sent', 'st-confirmed'], accepted: ['Accepted', 'st-delivered'],
  declined: ['Declined', 'st-cancelled'], converted: ['Converted', 'st-shot'],
};

export const docTitle = (type) => (type === 'invoice' && db.settings.gstin && num(db.settings.gstRate) > 0 ? 'TAX INVOICE' : DOC_TYPES[type].title);

export function newDoc(type, extra = {}) {
  const s = db.settings;
  return {
    type, no: '', date: todayStr(), customerId: null, walkin: { name: '', phone: '' },
    items: [], discount: 0, gstRate: num(s.gstRate), notes: '', status: type === 'estimate' ? 'draft' : 'issued',
    validTill: type === 'estimate' ? addDays(todayStr(), num(s.docs?.estimateValidDays) || 15) : '',
    mode: s.upiId ? 'upi' : 'cash', ref: '', payments: [], ...extra,
  };
}

export function docAmounts(d) {
  const lines = (d.items || []).map((i) => ({ ...i, amount: round2(num(i.qty || 1) * num(i.rate)) }));
  const subtotal = round2(lines.reduce((s, l) => s + l.amount, 0));
  const discount = Math.min(round2(num(d.discount)), subtotal);
  const taxable = round2(subtotal - discount);
  const gstRate = num(d.gstRate);
  const gst = round2((taxable * gstRate) / 100);
  const total = round2(taxable + gst);
  const paid = d.type === 'cashmemo' ? (d.status === 'cancelled' ? 0 : total) : round2((d.payments || []).reduce((s, p) => s + num(p.amount), 0));
  return { lines, subtotal, discount, taxable, gstRate, gst, total, paid, balance: round2(total - paid) };
}

export const partyName = (d) => (d.customerId ? get('customers', d.customerId)?.name : d.walkin?.name) || (d.type === 'cashmemo' ? 'Walk-in customer' : '—');
export const partyPhone = (d) => (d.customerId ? get('customers', d.customerId)?.phone : d.walkin?.phone) || '';

// ---------- posting ----------
function postDocVoucher(d) {
  if (d.type === 'estimate') return d;
  const a = docAmounts(d);
  if (d.status === 'cancelled' || a.total <= 0) {
    if (d.voucherId) { removeVoucher(d.voucherId); d.voucherId = null; }
    return d;
  }
  if (d.type === 'invoice' && !d.customerId) throw new Error('An invoice needs a customer (use a cash memo for walk-in sales)');
  const debit = d.type === 'cashmemo' ? modeLedger(d.mode) : customerLedger(d.customerId);
  const byLedger = {};
  for (const l of a.lines) {
    const key = (ITEM_KINDS[l.kind] || ITEM_KINDS.photo).ledger;
    byLedger[key] = round2((byLedger[key] || 0) + l.amount);
  }
  const lines = [{ ledgerId: debit, dr: a.total }];
  for (const [key, amt] of Object.entries(byLedger)) if (amt) lines.push({ ledgerId: L(key), cr: amt });
  if (a.discount) lines.push({ ledgerId: L('discount'), dr: a.discount });
  if (a.gst) lines.push({ ledgerId: L('gst'), cr: a.gst });
  const v = postVoucher({
    id: d.voucherId || undefined,
    type: 'Sales',
    date: d.date,
    narration: `${d.no} · ${partyName(d)}${d.type === 'cashmemo' ? ` · ${modeLabel(d.mode)}${d.ref ? ' ' + d.ref : ''}` : ''}`,
    lines,
    ref: { docId: d.id },
    auto: true,
  });
  d.voucherId = v.id;
  return d;
}

// Re-post a document's Sales entry from its items (used by the data health check).
export function repostDoc(d) { postDocVoucher(d); return upsert('docs', d); }

export function saveDoc(input) {
  need(input.type === 'estimate' ? 'bookings.create' : 'payments.receive');
  const isNew = !input.id;
  const d = { ...input, items: (input.items || []).filter((i) => String(i.desc || '').trim() && num(i.qty || 1) > 0) };
  if (!d.items.length) throw new Error('Add at least one item');
  if (d.type === 'invoice' && !d.customerId) throw new Error('Choose a customer for the invoice');
  if (isNew) { d.id = uid(); d.no = nextDocNo(d.type, d.date); d.createdAt = new Date().toISOString(); }
  postDocVoucher(d);
  const saved = upsert('docs', d);
  audit(isNew ? 'doc.create' : 'doc.edit', `${saved.no} · ${partyName(saved)} · ₹${docAmounts(saved).total}`, saved.id);
  return saved;
}

export function setDocStatus(d, status) {
  need(status === 'cancelled' ? 'payments.delete' : d.type === 'estimate' ? 'bookings.create' : 'payments.receive');
  if (status === 'cancelled' && (d.payments || []).length) throw new Error('This invoice has payments. Delete them first, then cancel.');
  if (status === 'cancelled' && d.planId) {
    const plan = get('plans', d.planId);
    if (plan && plan.status !== 'cancelled') throw new Error('Cancel the prepaid package first (Customer → Packages)');
  }
  const out = postDocVoucher({ ...d, status });
  upsert('docs', out);
  audit('doc.status', `${d.no} → ${status}`, d.id);
  return out;
}

export function deleteDoc(d) {
  if (d.type !== 'estimate') throw new Error('Invoices and cash memos are cancelled, not deleted, so the numbering stays complete');
  need('bookings.create');
  remove('docs', d.id);
  audit('doc.delete', d.no, d.id);
}

export function addDocPayment(d, { amount, mode = 'cash', date = todayStr(), ref = '', note = '' }) {
  need('payments.receive');
  if (d.type !== 'invoice') throw new Error('Payments are recorded against invoices');
  if (d.status === 'cancelled') throw new Error('This invoice is cancelled');
  amount = round2(num(amount));
  if (amount <= 0) throw new Error('Enter an amount');
  const p = { id: uid(), amount, mode, date, ref, note, receiptNo: nextDocNo('receipt', date) };
  const v = postVoucher({
    type: 'Receipt', date,
    narration: `${p.receiptNo} · ${d.no} payment${ref ? ` · Ref ${ref}` : ''}${note ? ` · ${note}` : ''}`,
    lines: [{ ledgerId: modeLedger(mode), dr: amount }, { ledgerId: customerLedger(d.customerId), cr: amount }],
    ref: { docId: d.id, paymentId: p.id },
    auto: true,
  });
  p.voucherId = v.id;
  d.payments = [...(d.payments || []), p];
  upsert('docs', d);
  audit('payment.add', `${d.no} · ₹${amount} ${mode}${ref ? ' · ' + ref : ''}`, d.id);
  return p;
}

export function deleteDocPayment(d, paymentId) {
  const p = (d.payments || []).find((x) => x.id === paymentId);
  if (!p) return;
  need('payments.delete');
  removeVoucher(p.voucherId);
  d.payments = d.payments.filter((x) => x.id !== paymentId);
  upsert('docs', d);
  audit('payment.delete', `${d.no} · ₹${p.amount} ${p.mode} (${p.date})`, d.id);
}

// ---------- booking invoice (view over the booking's own Sales voucher) ----------
export function bookingInvoiceNo(b) {
  if (!b.invoiceNo) { b.invoiceNo = nextDocNo('invoice', b.date); upsert('bookings', b); }
  return b.invoiceNo;
}
export function bookingLines(b) {
  const a = computeAmounts(b);
  const out = [];
  const plan = b.planId ? get('plans', b.planId) : null;
  if (plan) out.push({ desc: `${plan.name} – prepaid session`, sub: 'Covered by prepaid package', qty: 1, rate: 0, amount: 0 });
  else if (b.basePrice) out.push({ desc: b.pkgName, sub: b.photosIncluded ? `Includes ${b.photosIncluded} edited photos` : '', qty: 1, rate: b.basePrice, amount: b.basePrice });
  if (a.extraPhotos) out.push({ desc: b.basePrice || plan ? 'Extra edited photos' : 'Edited photos', qty: a.extraPhotos, rate: b.extraPhotoPrice, amount: round2(a.extraPhotos * b.extraPhotoPrice) });
  if (!out.length) out.push({ desc: b.pkgName + (b.seriesIndex > 1 ? ' (plan session)' : ''), qty: 1, rate: 0, amount: 0 });
  if (a.addons) out.push({ desc: b.addonsNote || 'Albums / prints / add-ons', qty: 1, rate: a.addons, amount: a.addons });
  return { lines: out, a };
}

// ---------- unified view model for the printable paper ----------
export function paperForDoc(d) {
  const a = docAmounts(d);
  const c = d.customerId ? get('customers', d.customerId) : null;
  return {
    type: d.type, title: docTitle(d.type), no: d.no, date: d.date, status: d.status,
    meta: [d.type === 'estimate' && d.validTill ? ['Valid till', d.validTill, 'date'] : null, d.type === 'cashmemo' ? ['Paid by', modeLabel(d.mode) + (d.ref ? ` · ${d.ref}` : '')] : null].filter(Boolean),
    party: { name: partyName(d), phone: partyPhone(d), baby: c?.babyName || '', address: c?.address || '', gstin: c?.gstin || '' },
    lines: a.lines.map((l) => ({ desc: l.desc, sub: l.note || '', qty: num(l.qty || 1), rate: num(l.rate), amount: l.amount })),
    totals: a, payments: d.type === 'invoice' ? d.payments || [] : [],
    showBalance: d.type === 'invoice', notes: d.notes, upiAmount: d.type === 'cashmemo' || d.status === 'cancelled' ? 0 : d.type === 'estimate' ? 0 : a.balance,
    upiNote: d.no, paid: d.type === 'cashmemo' && d.status !== 'cancelled',
  };
}
export function paperForBooking(b) {
  const { lines, a } = bookingLines(b);
  const c = customerOf(b) || {};
  return {
    type: 'invoice', title: docTitle('invoice'), no: bookingInvoiceNo(b), date: b.date, status: b.status === 'cancelled' || b.status === 'noshow' ? 'cancelled' : 'issued',
    meta: [['Booking', b.no], ['Shoot', b.date, 'date']],
    party: { name: c.name || '', phone: c.phone || '', baby: c.babyName || '', address: c.address || '', gstin: c.gstin || '' },
    lines, totals: { subtotal: round2(a.photoAmount + a.addons), discount: a.discount, taxable: a.taxable, gstRate: a.gstRate, gst: a.gst, total: a.total, paid: a.paid, balance: a.balance },
    payments: b.payments || [], showBalance: true, notes: '', upiAmount: a.balance, upiNote: b.no,
  };
}
export function paperForReceipt(src, p) {
  // src: booking or invoice doc
  const isBooking = !!src.start;
  const c = get('customers', src.customerId) || {};
  const against = isBooking ? `${src.no} · ${src.pkgName}` : src.no;
  const bal = isBooking ? computeAmounts(src).balance : docAmounts(src).balance;
  return {
    type: 'receipt', title: DOC_TYPES.receipt.title, no: p.receiptNo || '—', date: p.date,
    meta: [['Against', against], ['Mode', modeLabel(p.mode) + (p.ref ? ` · ${p.ref}` : '')]],
    party: { name: c.name || '', phone: c.phone || '', baby: c.babyName || '' },
    lines: [{ desc: `Received towards ${against}${p.note ? ` (${p.note})` : ''}`, qty: 1, rate: p.amount, amount: p.amount }],
    totals: { subtotal: p.amount, discount: 0, gst: 0, gstRate: 0, total: p.amount }, payments: [], showBalance: false,
    receiptBalance: bal, paid: true, upiAmount: 0,
  };
}

// ---------- lists ----------
export function allReceipts() {
  const out = [];
  for (const b of db.bookings) for (const p of b.payments || []) out.push({ p, src: b, kind: 'booking', customerId: b.customerId, against: b.no });
  for (const d of db.docs) for (const p of d.payments || []) out.push({ p, src: d, kind: 'doc', customerId: d.customerId, against: d.no });
  return out.sort((x, y) => (y.p.date + (y.p.receiptNo || '')).localeCompare(x.p.date + (x.p.receiptNo || '')));
}
export const receiptHref = (r) => `#/receipt/${r.src.id}/${r.p.id}`;
export function findPayment(srcId, paymentId) {
  const src = get('bookings', srcId) || get('docs', srcId);
  const p = src && (src.payments || []).find((x) => x.id === paymentId);
  return p ? { src, p } : null;
}

// ---------- amount in words (Indian numbering) ----------
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = (x) => (x < 20 ? ONES[x] : TENS[Math.floor(x / 10)] + (x % 10 ? ' ' + ONES[x % 10] : ''));
const three = (x) => [x >= 100 ? `${ONES[Math.floor(x / 100)]} Hundred` : '', x % 100 ? two(x % 100) : ''].filter(Boolean).join(' ');
export function inWords(amount) {
  const n = Math.abs(round2(num(amount)));
  let r = Math.floor(n);
  const paise = Math.round((n - r) * 100);
  const parts = [];
  const crore = Math.floor(r / 1e7); r %= 1e7;
  const lakh = Math.floor(r / 1e5); r %= 1e5;
  const thousand = Math.floor(r / 1000); r %= 1000;
  if (crore) parts.push(`${crore >= 100 ? three(crore % 1000) : two(crore)} Crore`);
  if (lakh) parts.push(`${two(lakh)} Lakh`);
  if (thousand) parts.push(`${two(thousand)} Thousand`);
  if (r) parts.push(three(r));
  return `Rupees ${parts.length ? parts.join(' ') : 'Zero'}${paise ? ` and ${two(paise)} Paise` : ''} Only`;
}
