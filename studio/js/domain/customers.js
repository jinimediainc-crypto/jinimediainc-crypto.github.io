import { addMonths, todayStr } from '../core/dates.js';
import { db } from '../core/store.js';
import { ledgerBalance } from './accounts.js';
import { DEAD_STATUSES, computeAmounts } from './bookings.js';
import { docAmounts } from './documents.js';
import { planState } from './plans.js';
import { sum } from '../core/format.js';

export const SOURCES = ['Instagram', 'Facebook', 'Google / Maps', 'Walk-in', 'Referral', 'Hospital / doctor', 'Repeat customer', 'Other'];

// Next baby milestone (1–12 months, 18 months, 2 and 3 years) on or after `from`.
function nextMilestone(dob, from = todayStr()) {
  if (!dob) return null;
  for (const m of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 18, 24, 36]) {
    const date = addMonths(dob, m);
    if (date >= from) return { date, months: m, label: m % 12 === 0 ? `${m / 12} year${m > 12 ? 's' : ''}` : `${m} months`, days: Math.round((new Date(date) - new Date(from)) / 864e5) };
  }
  return null;
}

// One place that computes a customer's relationship numbers (used by the list and the 360 view).
export function customerStats(c) {
  const today = todayStr();
  const bookings = db.bookings.filter((b) => b.customerId === c.id);
  const live = bookings.filter((b) => !DEAD_STATUSES.includes(b.status));
  const docs = db.docs.filter((d) => d.customerId === c.id);
  const sales = docs.filter((d) => d.type !== 'estimate' && d.status !== 'cancelled');
  const plans = db.plans.filter((p) => p.customerId === c.id);
  const billed = sum(live, (b) => computeAmounts(b).total) + sum(sales, (d) => docAmounts(d).total);
  const led = db.ledgers.find((l) => l.customerId === c.id);
  const balance = led ? ledgerBalance(led.id) : 0; // the books are the truth: + to collect, − advance held
  const visits = live.filter((b) => b.date < today || ['shot', 'editing', 'delivered'].includes(b.status));
  const upcoming = live.filter((b) => b.date >= today && !['delivered'].includes(b.status)).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  const activePlans = plans.filter((p) => planState(p).status === 'active');
  return {
    bookings, live, docs, plans, led, billed, balance, visits: visits.length,
    last: visits.map((b) => b.date).sort().pop() || '', next: upcoming[0] || null,
    credits: activePlans.reduce((n, p) => n + planState(p).left, 0), activePlans,
    openEstimates: docs.filter((d) => d.type === 'estimate' && ['draft', 'sent', 'accepted'].includes(d.status)),
    milestone: nextMilestone(c.babyDob),
  };
}
