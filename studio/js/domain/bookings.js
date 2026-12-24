import { addDays, todayStr } from '../core/dates.js';
import { emit } from '../core/events.js';
import { num, round2, sum } from '../core/format.js';
import { db, get, remove, upsert } from '../core/store.js';
import { customerLedger, postVoucher, removeVoucher, salesLines } from './accounts.js';
import { audit, need } from './auth.js';
import { receivePayment, removePayment } from './payments.js';

/** Statuses that free the slot and carry no revenue. */
export const DEAD_STATUSES = ['cancelled', 'noshow'];
export const isDead = (statusOrBooking) => DEAD_STATUSES.includes(typeof statusOrBooking === 'string' ? statusOrBooking : statusOrBooking.status);
export const isLive = (b) => !isDead(b);

export const STATUS = {
  tentative: { label: 'Tentative', cls: 'st-tentative' },
  confirmed: { label: 'Confirmed', cls: 'st-confirmed' },
  shot: { label: 'Shoot done', cls: 'st-shot' },
  editing: { label: 'Editing', cls: 'st-editing' },
  delivered: { label: 'Delivered', cls: 'st-delivered' },
  cancelled: { label: 'Cancelled', cls: 'st-cancelled' },
  noshow: { label: 'No-show', cls: 'st-noshow' },
};
export const PIPELINE = ['confirmed', 'shot', 'editing', 'delivered'];
export const NEXT_STEP = {
  tentative: ['confirmed', 'Confirm booking'],
  confirmed: ['shot', 'Mark shoot done'],
  shot: ['editing', 'Start editing'],
  editing: ['delivered', 'Mark delivered'],
};

export const PACKAGE_TYPES = {
  per_photo: 'Per photo',
  session: 'Single session',
  monthly: 'Monthly plan',
  festival: 'Festival special',
};

export function packageAvailableOn(p, date) {
  if (!p.active) return false;
  if (p.type === 'festival') return (!p.validFrom || date >= p.validFrom) && (!p.validTo || date <= p.validTo);
  return true;
}

export function activeFestivals(date = todayStr()) {
  return db.packages.filter((p) => p.type === 'festival' && p.active && (!p.validTo || p.validTo >= date) && (!p.validFrom || p.validFrom <= addDays(date, 30)));
}

// Pricing snapshot is stored on the booking so later package edits never change old bookings.
export function pricingFromPackage(p, { seriesChild = false } = {}) {
  return {
    packageId: p.id,
    pkgName: p.name,
    pkgType: p.type,
    basePrice: seriesChild ? 0 : num(p.price),
    photosIncluded: num(p.photos),
    extraPhotoPrice: p.extraPhotoPrice === '' || p.extraPhotoPrice == null ? num(db.settings.perPhotoPrice) : num(p.extraPhotoPrice),
  };
}

export function computeAmounts(b) {
  const photos = num(b.photos);
  const extraPhotos = Math.max(0, photos - num(b.photosIncluded));
  const photoAmount = round2(num(b.basePrice) + extraPhotos * num(b.extraPhotoPrice));
  const addons = num(b.addons);
  const discount = Math.min(num(b.discount), photoAmount + addons);
  const taxable = round2(photoAmount + addons - discount);
  const gstRate = num(b.gstRate ?? db.settings.gstRate);
  const gst = round2((taxable * gstRate) / 100);
  const total = round2(taxable + gst);
  const paid = sum(b.payments, (p) => p.amount);
  const s = db.settings;
  let advanceRequired = s.advanceType === 'fixed' ? num(s.advanceValue) : round2((total * num(s.advanceValue)) / 100);
  advanceRequired = Math.min(total, Math.round(advanceRequired));
  return {
    photos, extraPhotos, photoAmount, addons, discount, taxable, gstRate, gst, total, paid,
    balance: round2(total - paid),
    advanceRequired,
    advanceDue: Math.max(0, round2(advanceRequired - paid)),
  };
}

export function payStatus(b) {
  const a = computeAmounts(b);
  if (a.total <= 0) return { label: a.paid > 0 ? 'Paid' : 'Prepaid', cls: 'pay-paid' };
  if (a.balance <= 0.5) return { label: a.balance < -0.5 ? 'Overpaid' : 'Paid', cls: 'pay-paid' };
  if (a.paid > 0) return { label: 'Part paid', cls: 'pay-part' };
  return { label: 'Unpaid', cls: 'pay-unpaid' };
}

function nextBookingNo() {
  const n = db.bookings.map((b) => parseInt(String(b.no || '').replace(/\D/g, ''), 10) || 0);
  return `BK-${String((n.length ? Math.max(...n) : 0) + 1).padStart(4, '0')}`;
}

export const customerOf = (b) => get('customers', b.customerId);

// Keep the Sales voucher for a booking in sync with its amounts/status.
export function syncSalesVoucher(b) {
  const a = computeAmounts(b);
  const dead = isDead(b) || a.total <= 0;
  if (dead) {
    if (b.salesVoucherId) { removeVoucher(b.salesVoucherId); b.salesVoucherId = null; }
    return;
  }
  const lines = salesLines(customerLedger(b.customerId), { total: a.total, credits: { sales: a.photoAmount, addons: a.addons }, discount: a.discount, gst: a.gst });
  const v = postVoucher({
    id: b.salesVoucherId || undefined,
    type: 'Sales',
    date: b.date, // revenue is recognised on the shoot date
    narration: `${b.no} · ${b.pkgName} · ${a.photos} photos`,
    lines,
    ref: { bookingId: b.id },
    auto: true,
  });
  b.salesVoucherId = v.id;
}

export function saveBooking(b) {
  const isNew = !b.no;
  if (isNew) b.no = nextBookingNo();
  syncSalesVoucher(b);
  const saved = upsert('bookings', b);
  if (isNew) audit('booking.create', `${b.no} · ${b.pkgName} · ${b.date} ${b.start}`, b.id);
  return saved;
}

export function addPayment(b, input) {
  const p = receivePayment('bookings', b, input);
  emit('payment.added', { booking: b, payment: p });
  return p;
}

export const deletePayment = (b, paymentId) => removePayment('bookings', b, paymentId);

export function setStatus(b, status) {
  const prev = b.status;
  need(isDead(status) || isDead(prev) ? 'bookings.delete' : 'bookings.status');
  const wasLive = !isDead(b);
  const nowDead = isDead(status);
  // A monthly plan's price sits on its first live session; if that session is dropped, move it on.
  if (wasLive && nowDead && b.seriesId && num(b.basePrice) > 0) {
    const next = db.bookings
      .filter((x) => x.seriesId === b.seriesId && x.id !== b.id && !isDead(x))
      .sort((x, y) => x.seriesIndex - y.seriesIndex)[0];
    if (next) { next.basePrice = b.basePrice; b.basePrice = 0; saveBooking(next); }
  }
  b.status = status;
  b.statusLog = [...(b.statusLog || []), { status, at: new Date().toISOString() }];
  if (status === 'shot' && !b.editingDue) b.editingDue = addDays(todayStr(), Number(db.settings.editingDays) || 3);
  if (status === 'delivered') b.deliveredAt = todayStr();
  saveBooking(b);
  audit('booking.status', `${b.no}: ${STATUS[prev]?.label || prev} → ${STATUS[status]?.label || status}`, b.id);
  emit(`status.${status}`, { booking: b, prev });
}

export function deleteBooking(b) {
  need('bookings.delete');
  audit('booking.delete', `${b.no} · ${b.pkgName} · ${b.date}`, b.id);
  removeVoucher(b.salesVoucherId);
  (b.payments || []).forEach((p) => removeVoucher(p.voucherId));
  // keep links consistent: an estimate converted into this booking goes back to "accepted"
  db.docs.filter((d) => d.bookingId === b.id).forEach((d) => upsert('docs', { ...d, bookingId: null, status: d.type === 'estimate' ? 'accepted' : d.status }));
  remove('bookings', b.id);
}

export function logNotification(b, kind, to) {
  b.notifications = [...(b.notifications || []), { kind, to, at: new Date().toISOString() }];
  upsert('bookings', b);
}

export function findOrCreateCustomer({ id, name, phone, email, babyName, babyDob, notes }) {
  let c = id ? get('customers', id) : null;
  const digits = String(phone || '').replace(/\D/g, '');
  if (!c && digits) c = db.customers.find((x) => String(x.phone || '').replace(/\D/g, '').slice(-10) === digits.slice(-10));
  if (!c) c = { name, phone, email: email || '', babyName: babyName || '', babyDob: babyDob || '', notes: notes || '', createdAt: new Date().toISOString() };
  else {
    c = { ...c };
    if (name) c.name = name;
    if (phone) c.phone = phone;
    if (babyName) c.babyName = babyName;
    if (babyDob) c.babyDob = babyDob;
  }
  return upsert('customers', c);
}

// Babies with a month-birthday (or birthday) within `days`.
export function upcomingMilestones(days = 7) {
  const today = todayStr();
  const out = [];
  for (const c of db.customers) {
    if (!c.babyDob) continue;
    const dob = new Date(c.babyDob + 'T00:00:00');
    for (let i = 0; i <= days; i++) {
      const d = new Date(addDays(today, i) + 'T00:00:00');
      const months = (d.getFullYear() - dob.getFullYear()) * 12 + (d.getMonth() - dob.getMonth());
      if (months < 1 || months > 36) continue;
      if (d.getDate() !== dob.getDate()) continue;
      if (months > 12 && months % 12 !== 0 && months !== 18) continue;
      const label = months % 12 === 0 ? `${months / 12} year${months > 12 ? 's' : ''}` : `${months} months`;
      out.push({ c, date: addDays(today, i), months, label });
      break;
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
