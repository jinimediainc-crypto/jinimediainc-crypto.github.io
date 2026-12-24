// HR: leave accounting & payroll calculations.
import { db, upsert, remove, get } from './store.js';
import { monthStart, monthEnd, daysInMonth, parseDate, todayStr, round2, num } from './util.js';
import { L, modeLedger, postVoucher, removeVoucher, staffAdvanceLedger, ledgerBalance } from './accounts.js';
import { need, audit } from './auth.js';

export const LEAVE_TYPES = { paid: 'Paid leave', sick: 'Sick leave', unpaid: 'Unpaid (LOP)' };

// Count leave days of an approved leave falling inside [from, to].
function overlapDays(l, from, to) {
  const a = l.from > from ? l.from : from;
  const b = l.to < to ? l.to : to;
  if (a > b) return 0;
  if (l.halfDay) return 0.5;
  return Math.round((parseDate(b) - parseDate(a)) / 86400000) + 1;
}

export function leaveDays(l) { return l.halfDay ? 0.5 : Math.round((parseDate(l.to) - parseDate(l.from)) / 86400000) + 1; }

export function leaveSummary(staffId, ym) {
  const from = monthStart(ym), to = monthEnd(ym);
  const out = { paid: 0, sick: 0, unpaid: 0 };
  for (const l of db.leaves) {
    if (l.staffId !== staffId || l.status !== 'approved') continue;
    out[l.type] = (out[l.type] || 0) + overlapDays(l, from, to);
  }
  return out;
}

export function payDays(ym) {
  const b = db.settings.payrollBasis;
  return b === '26' ? 26 : b === '30' ? 30 : daysInMonth(ym);
}

export function computePayroll(staff, ym, { bonus = 0, advanceDeduction = 0 } = {}) {
  const base = num(staff.salary);
  const days = payDays(ym);
  const lv = leaveSummary(staff.id, ym);
  const allowed = num(staff.paidLeaves);
  const paidTaken = lv.paid + lv.sick;
  const excess = Math.max(0, paidTaken - allowed);
  const lopDays = round2(lv.unpaid + excess);
  const perDay = days ? base / days : 0;
  const deduction = Math.round(perDay * lopDays);
  const gross = Math.max(0, base - deduction + num(bonus));
  const adv = Math.min(num(advanceDeduction), gross);
  const net = round2(gross - adv);
  return { base, days, perDay: round2(perDay), leaves: lv, allowed, paidTaken, lopDays, deduction, bonus: num(bonus), gross, advanceDeduction: adv, net };
}

export const payrollRecord = (staffId, ym) => db.payroll.find((p) => p.staffId === staffId && p.month === ym) || null;

export function processPayroll(staff, ym, { bonus, advanceDeduction, mode = 'cash', date = todayStr() }) {
  need('payroll.run');
  const c = computePayroll(staff, ym, { bonus, advanceDeduction });
  if (c.gross <= 0) throw new Error('Nothing to pay');
  const lines = [{ ledgerId: L('salary'), dr: c.gross }];
  if (c.net) lines.push({ ledgerId: modeLedger(mode), cr: c.net });
  if (c.advanceDeduction) lines.push({ ledgerId: staffAdvanceLedger(staff.id), cr: c.advanceDeduction });
  const rec = upsert('payroll', { staffId: staff.id, month: ym, ...c, mode, paidOn: date });
  const v = postVoucher({ type: 'Payment', date, narration: `Salary ${ym} – ${staff.name}${c.lopDays ? ` (LOP ${c.lopDays} d)` : ''}`, lines, ref: { payrollId: rec.id }, auto: true });
  rec.voucherId = v.id;
  upsert('payroll', rec);
  audit('payroll.pay', `${staff.name} · ${ym} · net ₹${c.net}`, rec.id);
  return rec;
}

export function undoPayroll(rec) {
  need('payroll.run');
  audit('payroll.undo', `${rec.month} · ₹${rec.net}`, rec.id);
  removeVoucher(rec.voucherId);
  remove('payroll', rec.id);
}

export function giveAdvance(staff, { amount, mode = 'cash', date = todayStr(), note = '' }) {
  need('hr.manage');
  amount = num(amount);
  if (amount <= 0) throw new Error('Enter an amount');
  audit('advance.give', `${staff.name} · ₹${amount}`, staff.id);
  return postVoucher({ type: 'Payment', date, narration: `Salary advance – ${staff.name}${note ? ` · ${note}` : ''}`, lines: [{ ledgerId: staffAdvanceLedger(staff.id), dr: amount }, { ledgerId: modeLedger(mode), cr: amount }] });
}

export function advanceBalance(staffId) {
  const l = db.ledgers.find((x) => x.staffId === staffId);
  return l ? ledgerBalance(l.id) : 0;
}

export const staffName = (id) => get('staff', id)?.name || 'Staff';
