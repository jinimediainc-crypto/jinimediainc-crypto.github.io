import { fmtDate, fmtMonth, todayStr } from '../../core/dates.js';
import { confirmDialog, esc, formData, openSheet, options, toast } from '../../core/dom.js';
import { fmtMoney, num } from '../../core/format.js';
import { refresh } from '../../core/router.js';
import { db, get, remove, upsert } from '../../core/store.js';
import { PAY_MODES } from '../../domain/accounts.js';
import { audit, can, canEditLeave, myStaffId } from '../../domain/auth.js';
import { advanceBalance, computePayroll, giveAdvance, LEAVE_TYPES, processPayroll } from '../../domain/hr.js';
import { openLink, waLink } from '../../services/notify.js';
import { payslip } from './payslip.js';
import { isDead } from '../../domain/bookings.js';
import { moneyRows } from '../../ui/money.js';

export function staffSheet(s = null) {
  const x = s || { name: '', role: 'Assistant', phone: '', salary: '', paidLeaves: 1, joinDate: todayStr(), active: true, defaultOnShoots: false };
  const sh = openSheet({ title: s ? 'Edit staff' : 'Add staff', body: `<form class="form">
    <div class="grid-2"><label class="field"><span>Name *</span><input name="name" value="${esc(x.name)}" required></label>
    <label class="field"><span>Role</span><input name="role" value="${esc(x.role)}" list="roles"><datalist id="roles"><option>Photographer</option><option>Assistant</option><option>Editor</option><option>Reception</option><option>Makeup / Stylist</option></datalist></label></div>
    <div class="grid-2"><label class="field"><span>WhatsApp</span><input name="phone" type="tel" value="${esc(x.phone)}"></label>
    <label class="field"><span>Joining date</span><input name="joinDate" type="date" value="${esc(x.joinDate)}"></label></div>
    <div class="grid-2">${can('payroll.run') ? `<label class="field"><span>Monthly salary (₹)</span><input name="salary" type="number" min="0" inputmode="decimal" value="${esc(x.salary)}"></label>` : '<div class="field"><span>Monthly salary</span><div class="muted" style="padding:10px 0">Set by the owner (payroll)</div></div>'}
    <label class="field"><span>Paid leaves / month</span><input name="paidLeaves" type="number" min="0" step="0.5" value="${esc(x.paidLeaves)}"></label></div>
    <label class="check"><input type="checkbox" name="defaultOnShoots" ${x.defaultOnShoots ? 'checked' : ''}> Assign to every new shoot by default</label>
    <label class="check"><input type="checkbox" name="active" ${x.active !== false ? 'checked' : ''}> Currently working</label>
    <div class="btn-row">${s ? '<button type="button" class="btn btn-danger-ghost" data-del>Delete</button><span class="spacer"></span>' : ''}<button class="btn btn-primary">Save</button></div></form>` });
  const f = sh.el.querySelector('form');
  f.onsubmit = (e) => {
    e.preventDefault();
    const d = formData(f);
    if (!d.name) return toast('Name required', 'err');
    const saved = upsert('staff', { ...x, ...d, salary: can('payroll.run') ? num(d.salary) : num(x.salary), paidLeaves: num(d.paidLeaves) });
    audit(s ? 'staff.edit' : 'staff.create', `${saved.name} · ${saved.role}${s && num(s.salary) !== num(saved.salary) ? ` · salary ${s.salary} → ${saved.salary}` : ''}`, saved.id);
    sh.close(); toast('Saved'); refresh();
  };
  const del = sh.el.querySelector('[data-del]');
  if (del) del.onclick = async () => {
    if (db.payroll.some((p) => p.staffId === s.id)) return toast('Has payroll history – untick “Currently working” instead', 'err');
    if (await confirmDialog(`Delete ${s.name}?`, { ok: 'Delete', danger: true })) {
      db.leaves.filter((l) => l.staffId === s.id).forEach((l) => remove('leaves', l.id));
      remove('staff', s.id); audit('staff.delete', s.name, s.id); sh.close(); refresh();
    }
  };
}

export function leaveSheet(l = null) {
  const mgr = can('hr.manage');
  const staff = db.staff.filter((s) => (s.active !== false || s.id === l?.staffId) && (mgr || s.id === myStaffId()));
  if (!staff.length) return toast('Add staff first', 'err');
  const x = l || { staffId: mgr ? staff[0].id : myStaffId(), from: todayStr(), to: todayStr(), type: 'paid', halfDay: false, reason: '', status: mgr ? 'approved' : 'pending' };
  const sh = openSheet({ title: l ? 'Edit leave' : mgr ? 'Add leave' : 'Request leave', body: `<form class="form">
    ${mgr ? `<label class="field"><span>Staff</span><select name="staffId">${options(staff.map((s) => [s.id, s.name]), x.staffId)}</select></label>` : `<input type="hidden" name="staffId" value="${esc(x.staffId)}">`}
    <div class="grid-2"><label class="field"><span>From</span><input type="date" name="from" value="${esc(x.from)}" required></label><label class="field"><span>To</span><input type="date" name="to" value="${esc(x.to)}" required></label></div>
    <div class="grid-2"><label class="field"><span>Type</span><select name="type">${options(Object.entries(LEAVE_TYPES), x.type)}</select></label>
    ${mgr ? `<label class="field"><span>Status</span><select name="status">${options([['approved', 'Approved'], ['pending', 'Pending'], ['rejected', 'Rejected']], x.status)}</select></label>` : '<input type="hidden" name="status" value="pending"><div class="field"><span>Status</span><div class="muted" style="padding:10px 0">Sent for approval</div></div>'}</div>
    <label class="check"><input type="checkbox" name="halfDay" ${x.halfDay ? 'checked' : ''}> Half day</label>
    <label class="field"><span>Reason</span><input name="reason" value="${esc(x.reason)}"></label>
    <div data-clash></div>
    <div class="btn-row">${l && canEditLeave(l) ? '<button type="button" class="btn btn-danger-ghost" data-del>Delete</button><span class="spacer"></span>' : ''}<button class="btn btn-primary">${mgr || l ? 'Save' : 'Send request'}</button></div></form>` });
  const f = sh.el.querySelector('form');
  const check = () => {
    const d = formData(f);
    const n = db.bookings.filter((b) => (b.staffIds || []).includes(d.staffId) && b.date >= d.from && b.date <= d.to && !isDead(b)).length;
    sh.el.querySelector('[data-clash]').innerHTML = n ? `<div class="alert">⚠️ Assigned to ${n} shoot(s) in these dates – reassign the team on those bookings.</div>` : '';
  };
  f.oninput = check; check();
  f.onsubmit = (e) => {
    e.preventDefault();
    const d = formData(f);
    if (d.to < d.from) return toast('“To” must be on or after “From”', 'err');
    if (d.halfDay) d.to = d.from;
    if (!mgr) { d.staffId = myStaffId(); d.status = 'pending'; }
    const saved = upsert('leaves', { ...x, ...d });
    const who = get('staff', saved.staffId);
    audit(l ? 'leave.edit' : mgr ? 'leave.create' : 'leave.request', `${who?.name || ''} ${saved.from}–${saved.to} ${saved.type} (${saved.status})`, saved.id);
    sh.close(); toast(mgr ? 'Leave saved' : 'Leave request sent'); refresh();
    if (!mgr && !l && db.settings.ownerPhone) {
      confirmDialog('Tell the owner on WhatsApp?', { ok: 'Send', cancel: 'No' }).then((y) => y && openLink(waLink(db.settings.ownerPhone, `🌴 Leave request from ${who?.name}: ${fmtDate(saved.from)}${saved.to !== saved.from ? ' – ' + fmtDate(saved.to) : ''} (${LEAVE_TYPES[saved.type]}${saved.halfDay ? ', half day' : ''})${saved.reason ? `\nReason: ${saved.reason}` : ''}\nApprove in Studio Desk → HR → Leaves.`)));
    }
  };
  const del = sh.el.querySelector('[data-del]');
  if (del) del.onclick = () => { remove('leaves', l.id); audit('leave.delete', `${get('staff', l.staffId)?.name || ''} ${l.from}–${l.to}`, l.id); sh.close(); refresh(); };
}

export function paySheet(s, ym) {
  const adv = Math.max(0, advanceBalance(s.id));
  const sh = openSheet({ title: `Pay ${s.name} · ${fmtMonth(ym)}`, body: `<form class="form">
    <div class="summary-box" data-calc></div>
    <div class="grid-2"><label class="field"><span>Bonus / incentive (₹)</span><input name="bonus" type="number" min="0" inputmode="decimal" placeholder="0"></label>
    <label class="field"><span>Recover advance (₹)</span><input name="advanceDeduction" type="number" min="0" max="${adv}" inputmode="decimal" placeholder="0">${adv ? `<span class="hint">Outstanding advance: ${fmtMoney(adv)}</span>` : ''}</label></div>
    <div class="grid-2"><label class="field"><span>Paid via</span><select name="mode">${options(PAY_MODES, 'bank')}</select></label>
    <label class="field"><span>Payment date</span><input name="date" type="date" value="${todayStr()}"></label></div>
    <div class="btn-row"><button class="btn btn-primary">Confirm payment</button></div></form>` });
  const f = sh.el.querySelector('form');
  const calc = () => {
    const c = computePayroll(s, ym, { bonus: f.bonus.value, advanceDeduction: Math.min(num(f.advanceDeduction.value), adv) });
    sh.el.querySelector('[data-calc]').innerHTML = moneyRows([
      ['Monthly salary', c.base],
      [`Leave: paid ${c.leaves.paid} · sick ${c.leaves.sick} · unpaid ${c.leaves.unpaid} (allowed ${c.allowed})`, null],
      [`LOP ${c.lopDays} d × ${fmtMoney(c.perDay)}`, c.deduction, { neg: true }],
      c.bonus && ['Bonus', c.bonus],
      c.advanceDeduction && ['Advance recovered', c.advanceDeduction, { neg: true }],
      ['Net pay', c.net, { total: true }],
    ]);
  };
  f.oninput = calc; calc();
  f.onsubmit = (e) => {
    e.preventDefault();
    const d = formData(f);
    try {
      const rec = processPayroll(s, ym, { bonus: d.bonus, advanceDeduction: Math.min(num(d.advanceDeduction), adv), mode: d.mode, date: d.date });
      sh.close(); toast(`Salary paid: ${fmtMoney(rec.net)}`); refresh();
      payslip(rec);
    } catch (err) { toast(err.message, 'err'); }
  };
}

export function advanceSheet(s) {
  const sh = openSheet({ title: `Salary advance · ${s.name}`, body: `<form class="form">
    <p class="muted">Outstanding advance: <b>${fmtMoney(Math.max(0, advanceBalance(s.id)))}</b>. Recover it later while paying salary.</p>
    <div class="grid-2"><label class="field"><span>Amount (₹)</span><input name="amount" type="number" min="1" inputmode="decimal" required></label>
    <label class="field"><span>Paid via</span><select name="mode">${options(PAY_MODES, 'cash')}</select></label></div>
    <div class="grid-2"><label class="field"><span>Date</span><input name="date" type="date" value="${todayStr()}"></label><label class="field"><span>Note</span><input name="note"></label></div>
    <div class="btn-row"><button class="btn btn-primary">Give advance</button></div></form>` });
  sh.el.querySelector('form').onsubmit = (e) => {
    e.preventDefault();
    try { giveAdvance(s, formData(e.target)); sh.close(); toast('Advance recorded'); refresh(); } catch (err) { toast(err.message, 'err'); }
  };
}
