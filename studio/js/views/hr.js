import { db, get, upsert, remove } from '../store.js';
import { esc, fmtMoney, fmtDate, fmtDateShort, fmtMonth, todayStr, monthKey, monthStart, monthEnd, openSheet, formData, toast, confirmDialog, options, num, emptyState } from '../util.js';
import { LEAVE_TYPES, leaveDays, leaveSummary, computePayroll, payrollRecord, processPayroll, undoPayroll, giveAdvance, advanceBalance, payDays } from '../hr.js';
import { PAY_MODES, modeLabel } from '../accounts.js';
import { waLink, openLink } from '../notify.js';
import { initials } from './common.js';
import { go, refresh } from '../nav.js';

const TABS = [['staff', '👥 Staff'], ['leaves', '🌴 Leaves'], ['payroll', '💵 Payroll']];

export function hrView(ctx) {
  const tab = ctx.query.tab || 'staff';
  const ym = /^\d{4}-\d{2}$/.test(ctx.query.m || '') ? ctx.query.m : monthKey(todayStr());
  const actions = ctx.title('HR & Payroll', {
    actions: tab === 'staff' ? '<button class="btn btn-sm btn-primary" data-add>＋ Staff</button>' : tab === 'leaves' ? '<button class="btn btn-sm btn-primary" data-add>＋ Leave</button>' : '',
  });
  const add = actions.querySelector('[data-add]');
  if (add) add.onclick = () => (tab === 'staff' ? staffSheet() : leaveSheet());

  const head = `<div class="row-wrap"><div class="seg">${TABS.map(([k, l]) => `<button data-tab="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</div>
    ${tab !== 'staff' ? `<span class="spacer"></span><input type="month" value="${ym}" data-month style="max-width:180px">` : ''}</div>`;
  let body = '';
  if (tab === 'staff') body = staffTab(ym);
  else if (tab === 'leaves') body = leavesTab(ym);
  else body = payrollTab(ym);
  ctx.el.innerHTML = `<div class="stack">${head}${body}</div>`;
  ctx.el.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => go(`hr?tab=${b.dataset.tab}&m=${ym}`, { replace: true })));
  const m = ctx.el.querySelector('[data-month]');
  if (m) m.onchange = () => m.value && go(`hr?tab=${tab}&m=${m.value}`, { replace: true });

  // staff tab
  ctx.el.querySelectorAll('[data-staff]').forEach((b) => (b.onclick = () => staffSheet(get('staff', b.dataset.staff))));
  ctx.el.querySelectorAll('[data-advance]').forEach((b) => (b.onclick = () => advanceSheet(get('staff', b.dataset.advance))));
  // leaves tab
  ctx.el.querySelectorAll('[data-leave]').forEach((b) => (b.onclick = () => leaveSheet(get('leaves', b.dataset.leave))));
  ctx.el.querySelectorAll('[data-approve]').forEach((b) => (b.onclick = (e) => {
    e.stopPropagation();
    const l = get('leaves', b.dataset.approve);
    upsert('leaves', { ...l, status: b.dataset.to });
    toast(b.dataset.to === 'approved' ? 'Leave approved' : 'Leave rejected');
    const s = get('staff', l.staffId);
    if (s?.phone) confirmDialog(`Tell ${s.name} on WhatsApp?`, { ok: 'Send', cancel: 'No' }).then((y) => y && openLink(waLink(s.phone, `Hi ${s.name}, your leave from ${fmtDate(l.from)} to ${fmtDate(l.to)} is ${b.dataset.to}. – ${db.settings.studioName}`)));
    refresh();
  }));
  // payroll tab
  ctx.el.querySelectorAll('[data-pay]').forEach((b) => (b.onclick = () => paySheet(get('staff', b.dataset.pay), ym)));
  ctx.el.querySelectorAll('[data-slip]').forEach((b) => (b.onclick = () => payslip(get('payroll', b.dataset.slip))));
  ctx.el.querySelectorAll('[data-undo]').forEach((b) => (b.onclick = async () => {
    const rec = get('payroll', b.dataset.undo);
    if (await confirmDialog('Undo this salary payment? The accounting entry is removed too.', { ok: 'Undo', danger: true })) { undoPayroll(rec); toast('Payroll entry removed'); refresh(); }
  }));
}

function staffTab(ym) {
  const list = [...db.staff].sort((a, b) => (b.active !== false) - (a.active !== false) || a.name.localeCompare(b.name));
  if (!list.length) return `<div class="card">${emptyState('👥', 'No staff yet', 'Add assistants, editors and reception staff to track leave and run payroll.')}</div>`;
  return `<div class="card card-flush"><div class="list">${list.map((s) => {
    const lv = leaveSummary(s.id, ym);
    const adv = advanceBalance(s.id);
    return `<div class="item" style="${s.active === false ? 'opacity:.55' : ''}"><div class="avatar">${initials(s.name)}</div>
      <div class="item-main"><b>${esc(s.name)}</b><div class="item-sub">${esc(s.role || 'Staff')} · ${fmtMoney(s.salary)}/month · ${num(s.paidLeaves)} paid leave/month${lv.paid + lv.sick + lv.unpaid ? ` · ${lv.paid + lv.sick + lv.unpaid} d leave this month` : ''}${adv > 0 ? ` · advance ${fmtMoney(adv)}` : ''}</div></div>
      <div class="item-side" style="flex-direction:row"><button class="btn btn-sm btn-ghost" data-advance="${s.id}">Advance</button><button class="btn btn-sm btn-soft" data-staff="${s.id}">Edit</button></div></div>`;
  }).join('')}</div></div>`;
}

function leavesTab(ym) {
  const from = monthStart(ym), to = monthEnd(ym);
  const list = db.leaves.filter((l) => l.from <= to && l.to >= from).sort((a, b) => a.from.localeCompare(b.from));
  const pending = db.leaves.filter((l) => l.status === 'pending');
  const sum = db.staff.filter((s) => s.active !== false).map((s) => ({ s, lv: leaveSummary(s.id, ym) }));
  return `
    ${pending.length ? `<div class="alert">🕒 ${pending.length} leave request${pending.length > 1 ? 's' : ''} waiting for approval</div>` : ''}
    <div class="card card-flush"><div class="card-head"><h3>${esc(fmtMonth(ym))} summary</h3></div><div class="table-wrap"><table class="table"><thead><tr><th>Staff</th><th class="num">Paid</th><th class="num">Sick</th><th class="num">Unpaid</th><th class="num">Allowed</th></tr></thead><tbody>
      ${sum.map(({ s, lv }) => `<tr><td>${esc(s.name)}</td><td class="num">${lv.paid}</td><td class="num">${lv.sick}</td><td class="num">${lv.unpaid}</td><td class="num">${num(s.paidLeaves)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Add staff first</td></tr>'}
    </tbody></table></div></div>
    <div class="card card-flush"><div class="card-head"><h3>Leave records</h3></div><div class="list">${list.length ? list.map((l) => {
      const s = get('staff', l.staffId);
      return `<button class="item" data-leave="${l.id}"><div class="item-main"><b>${esc(s?.name || 'Staff')} · ${esc(LEAVE_TYPES[l.type])}</b><div class="item-sub">${esc(fmtDateShort(l.from))}${l.to !== l.from ? ' – ' + esc(fmtDateShort(l.to)) : ''} · ${leaveDays(l)} day${leaveDays(l) === 1 ? '' : 's'}${l.reason ? ' · ' + esc(l.reason) : ''}</div></div>
        <div class="item-side">${l.status === 'pending' ? `<span class="row"><span class="btn btn-sm btn-soft" data-approve="${l.id}" data-to="approved">Approve</span><span class="btn btn-sm btn-ghost" data-approve="${l.id}" data-to="rejected">Reject</span></span>` : `<span class="badge ${l.status === 'approved' ? 'st-delivered' : 'st-cancelled'}">${esc(l.status)}</span>`}</div></button>`;
    }).join('') : emptyState('🌴', 'No leave this month')}</div></div>`;
}

function payrollTab(ym) {
  const staff = db.staff.filter((s) => s.active !== false || payrollRecord(s.id, ym));
  if (!staff.length) return `<div class="card">${emptyState('💵', 'No staff', 'Add staff with their monthly salary to run payroll.')}</div>`;
  let totalNet = 0, paidNet = 0;
  const rows = staff.map((s) => {
    const rec = payrollRecord(s.id, ym);
    const c = rec || computePayroll(s, ym);
    totalNet += c.net; if (rec) paidNet += rec.net;
    const parts = [`Salary ${fmtMoney(c.base)}`, `LOP ${c.lopDays || 0} d${c.deduction ? ` (−${fmtMoney(c.deduction)})` : ''}`, c.bonus ? `Bonus ${fmtMoney(c.bonus)}` : '', c.advanceDeduction ? `Advance −${fmtMoney(c.advanceDeduction)}` : ''].filter(Boolean);
    return `<div class="item"><div class="avatar">${initials(s.name)}</div>
      <div class="item-main"><b>${esc(s.name)}</b><div class="item-sub" style="white-space:normal">${esc(s.role || 'Staff')} · ${parts.map(esc).join(' · ')}</div></div>
      <div class="item-side"><b class="num">${fmtMoney(c.net)}</b>${rec
        ? `<span class="row" style="gap:2px"><span class="badge st-delivered">Paid ${esc(fmtDateShort(rec.paidOn))}</span><button class="btn btn-sm btn-ghost" data-slip="${rec.id}">Slip</button><button class="icon-btn" data-undo="${rec.id}" aria-label="Undo payment" title="Undo">↩︎</button></span>`
        : `<button class="btn btn-sm btn-primary" data-pay="${s.id}">Pay</button>`}</div></div>`;
  }).join('');
  return `<div class="kpis"><div class="kpi"><small>Payroll ${esc(fmtMonth(ym))}</small><b>${fmtMoney(totalNet)}</b></div><div class="kpi"><small>Paid</small><b class="ok">${fmtMoney(paidNet)}</b></div><div class="kpi"><small>Pending</small><b class="${totalNet - paidNet > 0 ? 'danger-t' : ''}">${fmtMoney(totalNet - paidNet)}</b></div><div class="kpi"><small>Pay days basis</small><b>${payDays(ym)} days</b></div></div>
    <div class="card card-flush"><div class="list">${rows}</div></div>
    <p class="muted">LOP (loss of pay) = unpaid leave + paid/sick leave beyond the monthly allowance. Per-day rate = salary ÷ ${payDays(ym)} (change basis in Settings → Pricing & payments). Paying salary posts a Payment voucher to “Salaries & Wages”.</p>`;
}

function staffSheet(s = null) {
  const x = s || { name: '', role: 'Assistant', phone: '', salary: '', paidLeaves: 1, joinDate: todayStr(), active: true, defaultOnShoots: false };
  const sh = openSheet({ title: s ? 'Edit staff' : 'Add staff', body: `<form class="form">
    <div class="grid-2"><label class="field"><span>Name *</span><input name="name" value="${esc(x.name)}" required></label>
    <label class="field"><span>Role</span><input name="role" value="${esc(x.role)}" list="roles"><datalist id="roles"><option>Photographer</option><option>Assistant</option><option>Editor</option><option>Reception</option><option>Makeup / Stylist</option></datalist></label></div>
    <div class="grid-2"><label class="field"><span>WhatsApp</span><input name="phone" type="tel" value="${esc(x.phone)}"></label>
    <label class="field"><span>Joining date</span><input name="joinDate" type="date" value="${esc(x.joinDate)}"></label></div>
    <div class="grid-2"><label class="field"><span>Monthly salary (₹)</span><input name="salary" type="number" min="0" inputmode="decimal" value="${esc(x.salary)}"></label>
    <label class="field"><span>Paid leaves / month</span><input name="paidLeaves" type="number" min="0" step="0.5" value="${esc(x.paidLeaves)}"></label></div>
    <label class="check"><input type="checkbox" name="defaultOnShoots" ${x.defaultOnShoots ? 'checked' : ''}> Assign to every new shoot by default</label>
    <label class="check"><input type="checkbox" name="active" ${x.active !== false ? 'checked' : ''}> Currently working</label>
    <div class="btn-row">${s ? '<button type="button" class="btn btn-danger-ghost" data-del>Delete</button><span class="spacer"></span>' : ''}<button class="btn btn-primary">Save</button></div></form>` });
  const f = sh.el.querySelector('form');
  f.onsubmit = (e) => {
    e.preventDefault();
    const d = formData(f);
    if (!d.name) return toast('Name required', 'err');
    upsert('staff', { ...x, ...d, salary: num(d.salary), paidLeaves: num(d.paidLeaves) });
    sh.close(); toast('Saved'); refresh();
  };
  const del = sh.el.querySelector('[data-del]');
  if (del) del.onclick = async () => {
    if (db.payroll.some((p) => p.staffId === s.id)) return toast('Has payroll history – untick “Currently working” instead', 'err');
    if (await confirmDialog(`Delete ${s.name}?`, { ok: 'Delete', danger: true })) {
      db.leaves.filter((l) => l.staffId === s.id).forEach((l) => remove('leaves', l.id));
      remove('staff', s.id); sh.close(); refresh();
    }
  };
}

function leaveSheet(l = null) {
  const staff = db.staff.filter((s) => s.active !== false || s.id === l?.staffId);
  if (!staff.length) return toast('Add staff first', 'err');
  const x = l || { staffId: staff[0].id, from: todayStr(), to: todayStr(), type: 'paid', halfDay: false, reason: '', status: 'approved' };
  const sh = openSheet({ title: l ? 'Edit leave' : 'Add leave', body: `<form class="form">
    <label class="field"><span>Staff</span><select name="staffId">${options(staff.map((s) => [s.id, s.name]), x.staffId)}</select></label>
    <div class="grid-2"><label class="field"><span>From</span><input type="date" name="from" value="${esc(x.from)}" required></label><label class="field"><span>To</span><input type="date" name="to" value="${esc(x.to)}" required></label></div>
    <div class="grid-2"><label class="field"><span>Type</span><select name="type">${options(Object.entries(LEAVE_TYPES), x.type)}</select></label>
    <label class="field"><span>Status</span><select name="status">${options([['approved', 'Approved'], ['pending', 'Pending'], ['rejected', 'Rejected']], x.status)}</select></label></div>
    <label class="check"><input type="checkbox" name="halfDay" ${x.halfDay ? 'checked' : ''}> Half day</label>
    <label class="field"><span>Reason</span><input name="reason" value="${esc(x.reason)}"></label>
    <div data-clash></div>
    <div class="btn-row">${l ? '<button type="button" class="btn btn-danger-ghost" data-del>Delete</button><span class="spacer"></span>' : ''}<button class="btn btn-primary">Save</button></div></form>` });
  const f = sh.el.querySelector('form');
  const check = () => {
    const d = formData(f);
    const n = db.bookings.filter((b) => (b.staffIds || []).includes(d.staffId) && b.date >= d.from && b.date <= d.to && !['cancelled', 'noshow'].includes(b.status)).length;
    sh.el.querySelector('[data-clash]').innerHTML = n ? `<div class="alert">⚠️ Assigned to ${n} shoot(s) in these dates – reassign the team on those bookings.</div>` : '';
  };
  f.oninput = check; check();
  f.onsubmit = (e) => {
    e.preventDefault();
    const d = formData(f);
    if (d.to < d.from) return toast('“To” must be on or after “From”', 'err');
    if (d.halfDay) d.to = d.from;
    upsert('leaves', { ...x, ...d });
    sh.close(); toast('Leave saved'); refresh();
  };
  const del = sh.el.querySelector('[data-del]');
  if (del) del.onclick = () => { remove('leaves', l.id); sh.close(); refresh(); };
}

function paySheet(s, ym) {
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
    sh.el.querySelector('[data-calc]').innerHTML = `<span>Monthly salary</span><span class="num">${fmtMoney(c.base)}</span>
      <span>Leave: paid ${c.leaves.paid} · sick ${c.leaves.sick} · unpaid ${c.leaves.unpaid} (allowed ${c.allowed})</span><span></span>
      <span>LOP ${c.lopDays} d × ${fmtMoney(c.perDay)}</span><span class="num">− ${fmtMoney(c.deduction)}</span>
      ${c.bonus ? `<span>Bonus</span><span class="num">${fmtMoney(c.bonus)}</span>` : ''}
      ${c.advanceDeduction ? `<span>Advance recovered</span><span class="num">− ${fmtMoney(c.advanceDeduction)}</span>` : ''}
      <span class="total">Net pay</span><span class="total num">${fmtMoney(c.net)}</span>`;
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

function advanceSheet(s) {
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

function payslip(rec) {
  const s = get('staff', rec.staffId) || {};
  const st = db.settings;
  const sh = openSheet({ title: 'Payslip', wide: true, body: `<div class="doc print-area">
    <div class="row"><div class="spacer"><h2>${esc(st.studioName)}</h2><div class="muted">${esc(st.address)}</div></div><div class="r"><b>PAYSLIP</b><div class="muted">${esc(fmtMonth(rec.month))}</div></div></div><hr>
    <div><b>${esc(s.name)}</b> · ${esc(s.role || '')}${s.joinDate ? ` · joined ${esc(fmtDate(s.joinDate))}` : ''}</div>
    <table><tbody>
      <tr><td>Monthly salary</td><td class="r">${fmtMoney(rec.base)}</td></tr>
      <tr><td>Pay days basis</td><td class="r">${rec.days}</td></tr>
      <tr><td>Leave taken (paid ${rec.leaves?.paid || 0} · sick ${rec.leaves?.sick || 0} · unpaid ${rec.leaves?.unpaid || 0})</td><td class="r">allowed ${rec.allowed}</td></tr>
      <tr><td>Loss of pay (${rec.lopDays} days)</td><td class="r">− ${fmtMoney(rec.deduction)}</td></tr>
      ${rec.bonus ? `<tr><td>Bonus / incentive</td><td class="r">${fmtMoney(rec.bonus)}</td></tr>` : ''}
      ${rec.advanceDeduction ? `<tr><td>Advance recovered</td><td class="r">− ${fmtMoney(rec.advanceDeduction)}</td></tr>` : ''}
      <tr class="tot"><td>Net pay</td><td class="r">${fmtMoney(rec.net)}</td></tr>
    </tbody></table>
    <div class="muted">Paid on ${esc(fmtDate(rec.paidOn))} via ${esc(modeLabel(rec.mode))}</div>
  </div><div class="btn-row">${s.phone ? '<button class="btn btn-wa" data-wa>Send on WhatsApp</button>' : ''}<button class="btn btn-primary" data-print>Print / PDF</button></div>` });
  sh.el.querySelector('[data-print]').onclick = () => window.print();
  const wa = sh.el.querySelector('[data-wa]');
  if (wa) wa.onclick = () => openLink(waLink(s.phone, `Hi ${s.name}, your salary for ${fmtMonth(rec.month)}:\nSalary ${fmtMoney(rec.base)}\nLOP ${rec.lopDays} d: −${fmtMoney(rec.deduction)}${rec.bonus ? `\nBonus: ${fmtMoney(rec.bonus)}` : ''}${rec.advanceDeduction ? `\nAdvance recovered: −${fmtMoney(rec.advanceDeduction)}` : ''}\n*Net paid: ${fmtMoney(rec.net)}* (${modeLabel(rec.mode)}, ${fmtDate(rec.paidOn)})\n– ${st.studioName}`));
}
