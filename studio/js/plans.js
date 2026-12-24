// Prepaid packages ("plans"): a customer buys a package once (e.g. Baby's first year – 12 sessions),
// then books sessions whenever they like. Each booking that redeems a credit carries planId; credits
// left = sessions − bookings using the plan (cancelled bookings give the credit back; no-shows use it
// unless Settings say otherwise). Nothing is counted twice: the package is invoiced once at sale, and
// redeemed bookings are priced ₹0 except extra photos / add-ons.
import { db, get, upsert } from './store.js';
import { num, todayStr, addDays, round2 } from './util.js';
import { need, audit, myStaffId } from './auth.js';
import { newDoc, saveDoc, addDocPayment, setDocStatus } from './documents.js';

export const DEFAULT_VALIDITY = { monthly: 395, session: 180, festival: 90, per_photo: 180 };
export const validityDays = (p) => num(p?.validityDays) || DEFAULT_VALIDITY[p?.type] || 180;
export const sessionsOf = (p) => Math.max(1, num(p?.sessions) || 1);

export function planUses(plan) {
  const countNoShow = db.settings.noShowUsesCredit !== false;
  return db.bookings
    .filter((b) => b.planId === plan.id && b.status !== 'cancelled' && (countNoShow || b.status !== 'noshow'))
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
}

export function planState(plan, on = todayStr()) {
  const uses = planUses(plan);
  const used = uses.length;
  const left = Math.max(0, plan.sessions - used);
  const done = uses.filter((b) => ['shot', 'editing', 'delivered', 'noshow'].includes(b.status) || b.date < on).length;
  let status = 'active', label = 'Active', cls = 'st-delivered';
  if (plan.status === 'cancelled') { status = 'cancelled'; label = 'Cancelled'; cls = 'st-cancelled'; }
  else if (left <= 0) { status = 'used'; label = 'Fully used'; cls = 'st-noshow'; }
  else if (plan.expiry && plan.expiry < on) { status = 'expired'; label = 'Expired'; cls = 'st-cancelled'; }
  else if (plan.expiry && plan.expiry <= addDays(on, 30)) { label = 'Expiring soon'; cls = 'st-editing'; }
  return { uses, used, left, done, status, label, cls, over: used > plan.sessions };
}

export const sessionIndex = (b) => {
  const plan = b.planId && get('plans', b.planId);
  if (!plan) return 0;
  return planUses(plan).findIndex((x) => x.id === b.id) + 1;
};

// Plans a customer can use for a shoot on `date` (optionally keep one already linked when editing).
export function usablePlans(customerId, date = todayStr(), keepId = null) {
  return db.plans.filter((p) => p.customerId === customerId && (p.id === keepId || (() => {
    const s = planState(p, date);
    return s.status === 'active' && (!p.start || p.start <= date);
  })()));
}

export function redeemPricing(plan) {
  return {
    packageId: plan.packageId, pkgName: `${plan.name} · prepaid`, pkgType: plan.type,
    basePrice: 0, photosIncluded: num(plan.photosPerSession), extraPhotoPrice: num(plan.extraPhotoPrice),
    planId: plan.id,
  };
}

export function sellPlan({ customerId, packageId, start = todayStr(), expiry = '', price, paidNow = 0, mode = 'cash', ref = '' }) {
  need('bookings.create'); need('payments.receive');
  const p = get('packages', packageId);
  if (!p) throw new Error('Choose a package');
  if (!get('customers', customerId)) throw new Error('Choose a customer');
  const sessions = sessionsOf(p);
  const amount = round2(price === '' || price == null ? num(p.price) : num(price));
  const extra = p.extraPhotoPrice === '' || p.extraPhotoPrice == null ? num(db.settings.perPhotoPrice) : num(p.extraPhotoPrice);
  let plan = upsert('plans', {
    customerId, packageId, name: p.name, type: p.type, sessions, photosPerSession: num(p.photos), extraPhotoPrice: extra,
    durationMin: num(p.durationMin) || 60, price: amount, start, expiry: expiry || addDays(start, validityDays(p)),
    status: 'active', soldBy: myStaffId() || null, soldOn: todayStr(),
  });
  const inv = saveDoc(newDoc('invoice', {
    customerId, date: todayStr(), planId: plan.id,
    items: [{ id: 'i1', desc: `${p.name} – prepaid package: ${sessions} session${sessions > 1 ? 's' : ''}${p.photos ? `, ${p.photos} edited photos each` : ''}, valid till ${plan.expiry}`, qty: 1, rate: amount, kind: 'package', packageId }],
    notes: 'Book each session any time before the validity date. Extra photos and add-ons are billed separately.',
  }));
  plan = upsert('plans', { ...plan, docId: inv.id });
  if (num(paidNow) > 0) addDocPayment(inv, { amount: paidNow, mode, ref, note: 'Package payment' });
  audit('plan.sell', `${p.name} · ${get('customers', customerId)?.name} · ₹${amount}`, plan.id);
  return { plan, invoice: get('docs', inv.id) };
}

export function cancelPlan(plan) {
  need('payments.delete');
  const s = planState(plan);
  if (s.used) throw new Error(`${s.used} session(s) already booked with this package. Cancel those bookings first, or let it run out.`);
  const inv = plan.docId && get('docs', plan.docId);
  if (inv && (inv.payments || []).length) throw new Error('The package invoice has payments. Refund them (Accounts → Payment voucher) and delete them from the invoice first.');
  const out = upsert('plans', { ...plan, status: 'cancelled' });
  if (inv && inv.status !== 'cancelled') setDocStatus(inv, 'cancelled');
  audit('plan.cancel', plan.name, plan.id);
  return out;
}

export function extendPlan(plan, expiry) {
  need('bookings.edit');
  audit('plan.extend', `${plan.name} → ${expiry}`, plan.id);
  return upsert('plans', { ...plan, expiry });
}
