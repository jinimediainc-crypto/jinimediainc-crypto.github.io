import { addDays, addMonths, fromMin, todayStr, toMin } from '../core/dates.js';
import { silently } from '../core/events.js';
import { db, saveSettings, upsert } from '../core/store.js';
import { ensureLedgers, L, postVoucher } from '../domain/accounts.js';
import { addPayment, findOrCreateCustomer, pricingFromPackage, saveBooking, setStatus } from '../domain/bookings.js';
import { newDoc, saveDoc } from '../domain/documents.js';
import { redeemPricing, sellPlan } from '../domain/plans.js';
import { dayHours } from '../domain/schedule.js';

export function seedPackages() {
  if (db.packages.length) return;
  const y = todayStr().slice(0, 4);
  const pp = db.settings.perPhotoPrice || 800;
  const list = [
    { name: 'Per Photo', type: 'per_photo', price: 0, photos: 0, extraPhotoPrice: pp, durationMin: 60, description: 'Pay only for the edited photos you choose.' },
    { name: 'Newborn Session', type: 'session', price: 4999, photos: 8, extraPhotoPrice: '', durationMin: 120, description: '0–30 days. Wraps, props & 2 themes. Parents shot included.' },
    { name: 'Baby Milestone Session', type: 'session', price: 3499, photos: 6, extraPhotoPrice: '', durationMin: 60, description: '3, 6, 9 months or 1st birthday. 2 outfits, 1 theme.' },
    { name: 'Cake Smash (1st Birthday)', type: 'session', price: 5999, photos: 10, extraPhotoPrice: '', durationMin: 90, description: 'Themed set, cake, splash bath shots.' },
    { name: "Baby's First Year – Monthly Plan", type: 'monthly', price: 24000, photos: 5, sessions: 12, extraPhotoPrice: '', durationMin: 60, description: 'One shoot every month for 12 months. 5 edited photos per session.' },
    { name: '3-Month Mini Plan', type: 'monthly', price: 8499, photos: 5, sessions: 3, extraPhotoPrice: '', durationMin: 45, description: 'Three monthly mini shoots.' },
    { name: 'Christmas Mini Shoot', type: 'festival', price: 1999, photos: 4, extraPhotoPrice: '', durationMin: 30, validFrom: `${y}-12-10`, validTo: `${Number(y) + 1}-01-05`, description: 'Santa set, red & white props.' },
    { name: 'Janmashtami Little Krishna', type: 'festival', price: 2499, photos: 5, extraPhotoPrice: '', durationMin: 45, validFrom: `${y}-08-01`, validTo: `${y}-08-31`, description: 'Krishna costume, flute, matki set.' },
    { name: 'Diwali Festive Shoot', type: 'festival', price: 2499, photos: 5, extraPhotoPrice: '', durationMin: 45, validFrom: `${y}-10-10`, validTo: `${y}-11-15`, description: 'Diyas, rangoli & ethnic outfits.' },
  ];
  list.forEach((p) => upsert('packages', { sessions: 1, validFrom: '', validTo: '', active: true, ...p }));
}

function nextOpenDay(d, dir = 1) {
  for (let i = 0; i < 10 && !dayHours(d).open; i++) d = addDays(d, dir);
  return d;
}

export function loadSampleData() { return silently(loadSample); }

function loadSample() {
  ensureLedgers();
  seedPackages();
  const s = db.settings;
  if (!s.ownerPhone) saveSettings({ ownerName: s.ownerName || 'Rahul', ownerPhone: '9800000001', shopPhone: '9800000002', address: s.address || 'Shop 4, Sunrise Complex, MG Road', upiId: s.upiId || 'studio@upi', upiName: s.upiName || s.studioName });
  const pk = (name) => db.packages.find((p) => p.name === name) || db.packages[0];
  const staff = [
    upsert('staff', { name: 'Neha Shah', role: 'Assistant', phone: '9800000011', salary: 15000, paidLeaves: 1, joinDate: addMonths(todayStr(), -14), active: true, defaultOnShoots: true }),
    upsert('staff', { name: 'Imran Khan', role: 'Editor', phone: '9800000012', salary: 18000, paidLeaves: 1, joinDate: addMonths(todayStr(), -8), active: true }),
    upsert('staff', { name: 'Pooja Patel', role: 'Reception', phone: '9800000013', salary: 12000, paidLeaves: 1.5, joinDate: addMonths(todayStr(), -3), active: true }),
    upsert('staff', { name: 'Arjun Rao', role: 'Photographer', phone: '9800000014', salary: 22000, paidLeaves: 1, joinDate: addMonths(todayStr(), -20), active: true }),
  ];
  let n = 0;
  const today = todayStr();
  const people = [
    ['Priya Mehta', '9811111101', 'Aarav', addMonths(today, -6)],
    ['Sneha Joshi', '9811111102', 'Myra', addDays(today, -12)],
    ['Karan Desai', '9811111103', 'Vihaan', addMonths(today, -11)],
    ['Anjali Verma', '9811111104', 'Kiara', addMonths(today, -3)],
    ['Rohit Singh', '9811111105', 'Advik', addDays(addMonths(today, -9), 3)],
    ['Meera Iyer', '9811111106', 'Anaya', addMonths(today, -2)],
  ].map(([name, phone, babyName, babyDob]) => findOrCreateCustomer({ name, phone, babyName, babyDob }));

  const book = (ci, pkgName, date, start, { status = 'confirmed', photos, adv = 0, mode = 'upi', notes = '' } = {}) => {
    const p = pk(pkgName);
    const dur = p.durationMin || 60;
    const b = {
      customerId: people[ci].id, ...pricingFromPackage(p), date, start, end: fromMin(toMin(start) + dur),
      photos: photos ?? (p.photos || 10), addons: 0, discount: 0, status: 'confirmed', notes, staffIds: n++ % 2 === 0 ? [staff[3].id, staff[0].id] : [staff[0].id],
      payments: [], notifications: [], gstRate: 0,
    };
    saveBooking(b);
    if (adv) addPayment(b, { amount: adv, mode, date: date < today ? addDays(date, -3) : today, note: 'Advance' });
    if (status !== 'confirmed') {
      if (['shot', 'editing', 'delivered'].includes(status)) setStatus(b, 'shot');
      if (['editing', 'delivered'].includes(status)) setStatus(b, 'editing');
      if (status === 'delivered') setStatus(b, 'delivered');
      if (status === 'tentative') setStatus(b, 'tentative');
    }
    return b;
  };

  const t0 = nextOpenDay(today);
  const t1 = nextOpenDay(addDays(t0, 1));
  const p1 = nextOpenDay(addDays(today, -1), -1);
  const p3 = nextOpenDay(addDays(today, -4), -1);
  const p8 = nextOpenDay(addDays(today, -9), -1);
  book(0, 'Baby Milestone Session', t0, '10:30', { adv: 1000 });
  book(1, 'Newborn Session', t0, '15:00', { adv: 1500, notes: 'Newborn – keep room warm, white wraps' });
  book(2, 'Cake Smash (1st Birthday)', t1, '11:00', { adv: 2000, mode: 'cash', notes: 'Theme: jungle, cake from customer' });
  book(3, 'Christmas Mini Shoot', t1, '16:00', { status: 'tentative' });
  book(4, 'Per Photo', p1, '12:00', { status: 'editing', photos: 12, adv: 2000 });
  const d = book(5, 'Baby Milestone Session', p3, '11:30', { status: 'delivered', photos: 8, adv: 1000 });
  addPayment(d, { amount: 3499 + 2 * 800 - 1000, mode: 'upi', date: today, note: 'Final payment' });
  book(0, 'Newborn Session', p8, '10:00', { status: 'delivered', photos: 8, adv: 4999 });

  // CRM: where each customer came from
  ['Instagram', 'Referral', 'Google / Maps', 'Instagram', 'Walk-in', 'Hospital / doctor'].forEach((source, i) => upsert('customers', Object.assign(people[i], { source, tags: i === 0 ? ['Repeat', 'VIP'] : [] })));

  // Prepaid package sold to Anjali: one session used, one booked, one left
  const mini = pk('3-Month Mini Plan');
  const { plan } = sellPlan({ customerId: people[3].id, packageId: mini.id, start: addDays(today, -20), price: mini.price, paidNow: 5000, mode: 'upi' });
  const redeem = (date, start, done) => {
    const b = { customerId: people[3].id, ...redeemPricing(plan), date, start, end: fromMin(toMin(start) + (mini.durationMin || 45)), photos: 6, addons: 0, discount: 0, status: 'confirmed', notes: '', staffIds: [staff[3].id], payments: [], notifications: [], gstRate: 0 };
    saveBooking(b);
    if (done) { setStatus(b, 'shot'); setStatus(b, 'editing'); setStatus(b, 'delivered'); }
    return b;
  };
  redeem(nextOpenDay(addDays(today, -15), -1), '12:30', true);
  redeem(nextOpenDay(addDays(today, 12)), '11:00', false);

  // An estimate waiting for a reply, and a counter sale
  const cake = pk('Cake Smash (1st Birthday)');
  saveDoc(newDoc('estimate', { customerId: people[1].id, status: 'sent', discount: 500, notes: '1st birthday – jungle theme',
    items: [{ id: 'a', desc: cake.name, qty: 1, rate: cake.price, kind: 'photo', packageId: cake.id }, { id: 'b', desc: 'Photo album 12x18 (20 pages)', qty: 1, rate: 3500, kind: 'product' }] }));
  saveDoc(newDoc('cashmemo', { customerId: people[0].id, mode: 'cash',
    items: [{ id: 'a', desc: 'Prints 6x8', qty: 6, rate: 60, kind: 'product' }, { id: 'b', desc: 'Photo frame 8x10', qty: 1, rate: 650, kind: 'product' }] }));

  upsert('leaves', { staffId: staff[1].id, from: addDays(today, 2), to: addDays(today, 3), type: 'paid', halfDay: false, reason: 'Family function', status: 'pending' });
  upsert('leaves', { staffId: staff[2].id, from: addDays(today, -6), to: addDays(today, -6), type: 'sick', halfDay: false, reason: 'Fever', status: 'approved' });

  const m1 = `${today.slice(0, 7)}-01`;
  const v = (ledgerKey, amount, narration, mode = 'cash', date = m1) => postVoucher({ type: 'Payment', date: date > today ? today : date, narration, lines: [{ ledgerId: L(ledgerKey), dr: amount }, { ledgerId: L(mode), cr: amount }] });
  postVoucher({ type: 'Receipt', date: m1, narration: 'Opening capital introduced', lines: [{ ledgerId: L('bank'), dr: 50000 }, { ledgerId: L('cash'), dr: 10000 }, { ledgerId: L('capital'), cr: 60000 }] });
  v('rent', 18000, 'Studio rent', 'bank');
  v('electricity', 2600, 'Electricity + WiFi', 'upi', addDays(m1, 4));
  v('props', 3200, 'Christmas props & costumes', 'cash', addDays(m1, 6));
  v('marketing', 1500, 'Instagram ads', 'upi', addDays(m1, 8));
  saveSettings({ hoursReviewed: true, packagesReviewed: true });
}
