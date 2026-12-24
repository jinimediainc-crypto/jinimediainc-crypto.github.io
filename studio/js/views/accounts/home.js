import { monthEnd, monthKey, monthStart, todayStr } from '../../core/dates.js';
import { esc } from '../../core/dom.js';
import { fmtMoney, sum } from '../../core/format.js';
import { db } from '../../core/store.js';
import { cashBankSummary, profitLoss, receivables } from '../../domain/accounts.js';
import { can } from '../../domain/auth.js';
import { emptyState } from '../../ui/kit.js';
import { voucherTable, wireVoucherRows } from './daybook.js';
import { shortcuts } from './parts.js';
import { expenseSheet, voucherSheet } from './vouchers.js';

// ---------- gateway ----------
export function accountsHome(ctx) {
  ctx.title('Accounts', { actions: `<a class="btn btn-sm btn-ghost" href="#/help#accounts">How it works</a>` });
  const ym = monthKey(todayStr());
  const pl = profitLoss(monthStart(ym), monthEnd(ym));
  const cb = cashBankSummary();
  const due = sum(receivables().filter((r) => r.bal > 0), (r) => r.bal);
  const recent = [...db.vouchers].sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt)).slice(0, 8);
  const tiles = [
    ['Receipt', '💰', 'Money received', 'F6'], ['Payment', '💸', 'Expense / money paid', 'F5'], ['Sales', '🧾', 'Invoice (non-booking)', 'F8'],
    ['Contra', '🔁', 'Cash ⇄ Bank/UPI', 'F4'], ['Journal', '📝', 'Adjustment entry', 'F7'],
  ];
  const reports = [
    ['accounts/daybook', '📖', 'Day Book', 'All vouchers by date'], ['accounts/ledgers', '📚', 'Ledgers', 'Accounts & balances'],
    ['accounts/pl', '📈', 'Profit & Loss', 'Income vs expenses'], ['accounts/bs', '⚖️', 'Balance Sheet', 'Assets & liabilities'],
    ['accounts/tb', '🧮', 'Trial Balance', 'Debit = Credit check'], ['accounts/outstanding', '⏳', 'Outstanding', 'Who owes you'],
  ];
  ctx.el.innerHTML = `<div class="stack">
    <div class="kpis">
      ${cb.map((r) => `<a class="kpi" href="#/accounts/ledger/${r.l.id}"><small>${esc(r.l.name)}</small><b>${fmtMoney(r.bal)}</b></a>`).join('')}
      <a class="kpi" href="#/accounts/outstanding"><small>To collect</small><b class="${due > 0 ? 'danger-t' : ''}">${fmtMoney(due)}</b></a>
      <a class="kpi" href="#/accounts/pl"><small>Profit this month</small><b class="${pl.net >= 0 ? 'ok' : 'danger-t'}">${fmtMoney(pl.net)}</b><small>Income ${fmtMoney(pl.totalIncome)} · Exp ${fmtMoney(pl.totalExpense)}</small></a>
    </div>
    ${can('accounts.edit') || can('expenses.add') ? `<div class="section-title">Vouchers</div>
    <div class="menu-grid">${can('accounts.edit') ? tiles.map(([t, i, d, k]) => `<button class="menu-tile" data-v="${t}"><span class="ico">${i}</span><b>${t}</b><small class="muted">${d}</small><span class="kbd">${k}</span></button>`).join('') : ''}
      ${can('expenses.add') ? '<button class="menu-tile" data-exp><span class="ico">🧾</span><b>Quick expense</b><small class="muted">Rent, props, lab…</small></button>' : ''}</div>` : ''}
    <div class="section-title">Reports</div>
    <div class="menu-grid">${reports.map(([h, i, t, d]) => `<a class="menu-tile" href="#/${h}"><span class="ico">${i}</span><b>${t}</b><small class="muted">${d}</small></a>`).join('')}</div>
    <div class="card card-flush"><div class="card-head"><h3>Recent entries</h3><a class="btn btn-sm btn-ghost" href="#/accounts/daybook">Day Book ›</a></div>
      ${recent.length ? voucherTable(recent) : emptyState('📒', 'No entries yet', 'Bookings and payments create entries automatically.')}</div>
    <p class="muted">💡 Bookings post <b>Sales</b> vouchers and payments post <b>Receipt</b> vouchers automatically. Salary payments post <b>Payment</b> vouchers. Keyboard: F4–F8 like Tally.</p>
  </div>`;
  ctx.el.querySelectorAll('[data-v]').forEach((b) => (b.onclick = () => voucherSheet(b.dataset.v)));
  ctx.el.querySelector('[data-exp]') && (ctx.el.querySelector('[data-exp]').onclick = () => expenseSheet());
  wireVoucherRows(ctx.el);
  return shortcuts(ctx);
}
