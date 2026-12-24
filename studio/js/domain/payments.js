// Money received against a booking or an invoice. Every payment gets one numbered receipt
// (RCT/FY/0001) and one Receipt voucher: Dr Cash/UPI/Bank, Cr the customer.
import { todayStr } from '../core/dates.js';
import { num, round2 } from '../core/format.js';
import { get, uid, upsert } from '../core/store.js';
import { customerLedger, modeLedger, postVoucher, removeVoucher } from './accounts.js';
import { audit, need } from './auth.js';
import { nextDocNo } from './docnum.js';

// collection holding the source record → key that links its vouchers back to it
const LINK_KEY = { bookings: 'bookingId', docs: 'docId' };

/** Post – or re-post after a repair – the Receipt voucher for payment p of src. */
export function postReceipt(coll, src, p) {
  p.voucherId = postVoucher({
    id: p.voucherId && get('vouchers', p.voucherId) ? p.voucherId : undefined,
    type: 'Receipt',
    date: p.date,
    narration: `${p.receiptNo ? p.receiptNo + ' · ' : ''}${src.no} payment${p.ref ? ` · Ref ${p.ref}` : ''}${p.note ? ` · ${p.note}` : ''}`,
    lines: [{ ledgerId: modeLedger(p.mode), dr: p.amount }, { ledgerId: customerLedger(src.customerId), cr: p.amount }],
    ref: { [LINK_KEY[coll]]: src.id, paymentId: p.id },
    auto: true,
  }).id;
  return p;
}

export function receivePayment(coll, src, { amount, mode = 'cash', date = todayStr(), ref = '', note = '' }) {
  need('payments.receive');
  amount = round2(num(amount));
  if (amount <= 0) throw new Error('Enter an amount');
  const p = postReceipt(coll, src, { id: uid(), amount, mode, date, ref, note, receiptNo: nextDocNo('receipt', date) });
  src.payments = [...(src.payments || []), p];
  upsert(coll, src);
  audit('payment.add', `${src.no} · ₹${amount} ${mode}${ref ? ' · ' + ref : ''}`, src.id);
  return p;
}

export function removePayment(coll, src, paymentId) {
  const p = (src.payments || []).find((x) => x.id === paymentId);
  if (!p) return null;
  need('payments.delete');
  removeVoucher(p.voucherId);
  src.payments = src.payments.filter((x) => x.id !== paymentId);
  upsert(coll, src);
  audit('payment.delete', `${src.no} · ₹${p.amount} ${p.mode} (${p.date})`, src.id);
  return p;
}
