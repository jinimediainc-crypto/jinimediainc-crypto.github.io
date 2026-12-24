import { fmtDate, fmtDateShort, fmtMonth, monthEnd, monthKey, monthStart, todayStr } from '../../core/dates.js';
import { confirmDialog, esc, toast } from '../../core/dom.js';
import { fmtMoney, num } from '../../core/format.js';
import { go, refresh } from '../../core/router.js';
import { db, get, upsert } from '../../core/store.js';
import { audit, can, canEditLeave, canSeeLeave, canSeeSalary, canSeeStaff, myStaffId, rbacOn, roleById } from '../../domain/auth.js';
import { advanceBalance, computePayroll, LEAVE_TYPES, leaveDays, leaveSummary, payDays, payrollRecord, undoPayroll } from '../../domain/hr.js';
import { openLink, waLink } from '../../services/notify.js';
import { avatar, emptyState } from '../../ui/kit.js';
import { myPayslips, payslip } from './payslip.js';
import { advanceSheet, leaveSheet, paySheet, staffSheet } from './sheets.js';
import { onSeg, seg } from '../../ui/seg.js';

export function hrView(ctx) {
  const tab = ctx.query.tab || 'staff';
  const ym = /^\d{4}-\d{2}$/.test(ctx.query.m || '') ? ctx.query.m : monthKey(todayStr());
  const self = !can('hr.view_all');
  const TABS = [['staff', self ? '👤 Me' : '👥 Staff'], ['leaves', self ? '🌴 My leave' : '🌴 Leaves'], ['payroll', can('payroll.run') ? '💵 Payroll' : '💵 My payslips']];
  const canAddLeave = can('hr.manage') || !!myStaffId();
  const actions = ctx.title(self ? 'My HR' : 'HR & Payroll', {
    actions: tab === 'staff' && can('hr.manage') ? '<button class="btn btn-sm btn-primary" data-add>＋ Staff</button>' : tab === 'leaves' && canAddLeave ? `<button class="btn btn-sm btn-primary" data-add>${can('hr.manage') ? '＋ Leave' : '＋ Request leave'}</button>` : '',
  });
  const add = actions.querySelector('[data-add]');
  if (add) add.onclick = () => (tab === 'staff' ? staffSheet() : leaveSheet());

  const head = `<div class="row-wrap">${seg('tab', TABS, tab)}
    ${tab !== 'staff' ? `<span class="spacer"></span><input type="month" value="${ym}" data-month style="max-width:180px">` : ''}</div>`;
  let body = '';
  if (tab === 'staff') body = staffTab(ym);
  else if (tab === 'leaves') body = leavesTab(ym);
  else body = payrollTab(ym);
  ctx.el.innerHTML = `<div class="stack">${head}${body}</div>`;
  onSeg(ctx.el, 'tab', (v) => go(`hr?tab=${v}&m=${ym}`, { replace: true }));
  const m = ctx.el.querySelector('[data-month]');
  if (m) m.onchange = () => m.value && go(`hr?tab=${tab}&m=${m.value}`, { replace: true });

  // staff tab
  ctx.el.querySelectorAll('[data-staff]').forEach((b) => (b.onclick = () => staffSheet(get('staff', b.dataset.staff))));
  ctx.el.querySelectorAll('[data-advance]').forEach((b) => (b.onclick = () => advanceSheet(get('staff', b.dataset.advance))));
  // leaves tab
  ctx.el.querySelectorAll('[data-leave]').forEach((b) => (b.onclick = () => leaveSheet(get('leaves', b.dataset.leave))));
  ctx.el.querySelectorAll('[data-approve]').forEach((b) => (b.onclick = (e) => {
    e.stopPropagation();
    if (!can('hr.manage')) return;
    const l = get('leaves', b.dataset.approve);
    upsert('leaves', { ...l, status: b.dataset.to });
    audit(`leave.${b.dataset.to === 'approved' ? 'approve' : 'reject'}`, `${get('staff', l.staffId)?.name || ''} ${l.from}–${l.to}`, l.id);
    toast(b.dataset.to === 'approved' ? 'Leave approved' : 'Leave rejected');
    refresh();
    const s = get('staff', l.staffId);
    if (s?.phone) confirmDialog(`Tell ${s.name} on WhatsApp?`, { ok: 'Send', cancel: 'No' }).then((y) => y && openLink(waLink(s.phone, `Hi ${s.name}, your leave from ${fmtDate(l.from)} to ${fmtDate(l.to)} is ${b.dataset.to}. – ${db.settings.studioName}`)));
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
  const list = db.staff.filter(canSeeStaff).sort((a, b) => (b.active !== false) - (a.active !== false) || a.name.localeCompare(b.name));
  if (!list.length) return `<div class="card">${emptyState('👥', 'No staff yet', can('hr.manage') ? 'Add assistants, editors and reception staff to track leave and run payroll.' : '')}</div>`;
  return `<div class="card card-flush"><div class="list">${list.map((s) => {
    const lv = leaveSummary(s.id, ym);
    const adv = advanceBalance(s.id);
    return `<div class="item" style="${s.active === false ? 'opacity:.55' : ''}">${avatar(s.name)}
      <div class="item-main"><b>${esc(s.name)}</b><div class="item-sub">${esc(s.role || 'Staff')}${canSeeSalary(s) ? ` · ${fmtMoney(s.salary)}/month` : ''} · ${num(s.paidLeaves)} paid leave/month${lv.paid + lv.sick + lv.unpaid ? ` · ${lv.paid + lv.sick + lv.unpaid} d leave this month` : ''}${adv > 0 && canSeeSalary(s) ? ` · advance ${fmtMoney(adv)}` : ''}</div>
        ${rbacOn() ? `<div class="item-sub">${s.accessRole && s.canLogin !== false && s.pinHash ? `🔑 App login: <span class="role-pill">${esc(roleById(s.accessRole)?.name || s.accessRole)}</span>` : 'No app login'}</div>` : ''}</div>
      ${can('hr.manage') ? `<div class="item-side" style="flex-direction:row"><button class="btn btn-sm btn-ghost" data-advance="${s.id}">Advance</button><button class="btn btn-sm btn-soft" data-staff="${s.id}">Edit</button></div>` : ''}</div>`;
  }).join('')}</div></div>`;
}

function leavesTab(ym) {
  const from = monthStart(ym), to = monthEnd(ym);
  const list = db.leaves.filter((l) => l.from <= to && l.to >= from && canSeeLeave(l)).sort((a, b) => a.from.localeCompare(b.from));
  const pending = db.leaves.filter((l) => l.status === 'pending' && canSeeLeave(l));
  const sum = db.staff.filter((s) => s.active !== false && canSeeStaff(s)).map((s) => ({ s, lv: leaveSummary(s.id, ym) }));
  return `
    ${pending.length ? `<div class="alert">🕒 ${pending.length} leave request${pending.length > 1 ? 's' : ''} waiting for approval${can('hr.manage') ? '' : ' by the owner/manager'}</div>` : ''}
    <div class="card card-flush"><div class="card-head"><h3>${esc(fmtMonth(ym))} summary</h3></div><div class="table-wrap"><table class="table"><thead><tr><th>Staff</th><th class="num">Paid</th><th class="num">Sick</th><th class="num">Unpaid</th><th class="num">Allowed</th></tr></thead><tbody>
      ${sum.map(({ s, lv }) => `<tr><td>${esc(s.name)}</td><td class="num">${lv.paid}</td><td class="num">${lv.sick}</td><td class="num">${lv.unpaid}</td><td class="num">${num(s.paidLeaves)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Add staff first</td></tr>'}
    </tbody></table></div></div>
    <div class="card card-flush"><div class="card-head"><h3>Leave records</h3></div><div class="list">${list.length ? list.map((l) => {
      const s = get('staff', l.staffId);
      return `<button class="item" ${canEditLeave(l) ? `data-leave="${l.id}"` : 'disabled'}><div class="item-main"><b>${esc(s?.name || 'Staff')} · ${esc(LEAVE_TYPES[l.type])}</b><div class="item-sub">${esc(fmtDateShort(l.from))}${l.to !== l.from ? ' – ' + esc(fmtDateShort(l.to)) : ''} · ${leaveDays(l)} day${leaveDays(l) === 1 ? '' : 's'}${l.reason ? ' · ' + esc(l.reason) : ''}</div></div>
        <div class="item-side">${l.status === 'pending' && can('hr.manage') ? `<span class="row"><span class="btn btn-sm btn-soft" data-approve="${l.id}" data-to="approved">Approve</span><span class="btn btn-sm btn-ghost" data-approve="${l.id}" data-to="rejected">Reject</span></span>` : `<span class="badge ${l.status === 'approved' ? 'st-delivered' : 'st-cancelled'}">${esc(l.status)}</span>`}</div></button>`;
    }).join('') : emptyState('🌴', 'No leave this month')}</div></div>`;
}

function payrollTab(ym) {
  if (!can('payroll.run')) return myPayslips();
  const staff = db.staff.filter((s) => (s.active !== false || payrollRecord(s.id, ym)) && !s.noPayroll);
  if (!staff.length) return `<div class="card">${emptyState('💵', 'No staff', 'Add staff with their monthly salary to run payroll.')}</div>`;
  let totalNet = 0, paidNet = 0;
  const rows = staff.map((s) => {
    const rec = payrollRecord(s.id, ym);
    const c = rec || computePayroll(s, ym);
    totalNet += c.net; if (rec) paidNet += rec.net;
    const parts = [`Salary ${fmtMoney(c.base)}`, `LOP ${c.lopDays || 0} d${c.deduction ? ` (−${fmtMoney(c.deduction)})` : ''}`, c.bonus ? `Bonus ${fmtMoney(c.bonus)}` : '', c.advanceDeduction ? `Advance −${fmtMoney(c.advanceDeduction)}` : ''].filter(Boolean);
    return `<div class="item">${avatar(s.name)}
      <div class="item-main"><b>${esc(s.name)}</b><div class="item-sub wrap">${esc(s.role || 'Staff')} · ${parts.map(esc).join(' · ')}</div></div>
      <div class="item-side"><b class="num">${fmtMoney(c.net)}</b>${rec
        ? `<span class="row" style="gap:2px"><span class="badge st-delivered">Paid ${esc(fmtDateShort(rec.paidOn))}</span><button class="btn btn-sm btn-ghost" data-slip="${rec.id}">Slip</button><button class="icon-btn" data-undo="${rec.id}" aria-label="Undo payment" title="Undo">↩︎</button></span>`
        : `<button class="btn btn-sm btn-primary" data-pay="${s.id}">Pay</button>`}</div></div>`;
  }).join('');
  return `<div class="kpis"><div class="kpi"><small>Payroll ${esc(fmtMonth(ym))}</small><b>${fmtMoney(totalNet)}</b></div><div class="kpi"><small>Paid</small><b class="ok">${fmtMoney(paidNet)}</b></div><div class="kpi"><small>Pending</small><b class="${totalNet - paidNet > 0 ? 'danger-t' : ''}">${fmtMoney(totalNet - paidNet)}</b></div><div class="kpi"><small>Pay days basis</small><b>${payDays(ym)} days</b></div></div>
    <div class="card card-flush"><div class="list">${rows}</div></div>
    <p class="muted">LOP (loss of pay) = unpaid leave + paid/sick leave beyond the monthly allowance. Per-day rate = salary ÷ ${payDays(ym)} (change basis in Settings → Pricing & payments). Paying salary posts a Payment voucher to “Salaries & Wages”.</p>`;
}
