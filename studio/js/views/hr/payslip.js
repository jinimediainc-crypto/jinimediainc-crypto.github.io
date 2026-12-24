import { fmtDate, fmtDateShort, fmtMonth } from '../../core/dates.js';
import { esc, openSheet } from '../../core/dom.js';
import { fmtMoney } from '../../core/format.js';
import { db, get } from '../../core/store.js';
import { modeLabel } from '../../domain/accounts.js';
import { canSeePayroll } from '../../domain/auth.js';
import { openLink, waLink } from '../../services/notify.js';
import { emptyState } from '../../ui/kit.js';

export function myPayslips() {
  const recs = db.payroll.filter(canSeePayroll).sort((a, b) => b.month.localeCompare(a.month));
  return `<div class="card card-flush"><div class="list">${recs.length ? recs.map((r) => `<button class="item" data-slip="${r.id}"><div class="item-main"><b>${esc(fmtMonth(r.month))}</b><div class="item-sub">Paid ${esc(fmtDateShort(r.paidOn))} · ${esc(modeLabel(r.mode))}${r.lopDays ? ` · LOP ${r.lopDays} d` : ''}</div></div><div class="item-side"><b class="num">${fmtMoney(r.net)}</b></div></button>`).join('')
    : emptyState('💵', 'No payslips yet', 'Your payslips appear here after salary is paid.')}</div></div>`;
}

export function payslip(rec) {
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
