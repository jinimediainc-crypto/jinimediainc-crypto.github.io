import { todayStr } from '../../core/dates.js';
import { esc } from '../../core/dom.js';
import { fmtMoney, sum } from '../../core/format.js';
import { go } from '../../core/router.js';
import { get } from '../../core/store.js';
import { balanceSheet, profitLoss, receivables, trialBalance } from '../../domain/accounts.js';
import { openLink, waLink } from '../../services/notify.js';
import { emptyState } from '../../ui/kit.js';
import { paymentReminderText } from './ledgers.js';
import { getRange, rangeBar, wireRange } from './parts.js';

// ---------- reports ----------
export function trialBalanceView(ctx) {
  const asOf = ctx.query.to || todayStr();
  ctx.title('Trial Balance', { back: true });
  const tb = trialBalance(asOf);
  const groups = [...new Set(tb.rows.map((r) => r.l.group))];
  ctx.el.innerHTML = `<div class="stack"><div class="row"><span class="muted">As on</span><input type="date" value="${asOf}" style="max-width:170px" data-asof></div>
    <div class="card card-flush"><div class="table-wrap"><table class="table"><thead><tr><th>Particulars</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead><tbody>
    ${groups.map((g) => `<tr class="grp"><td colspan="3">${esc(g)}</td></tr>${tb.rows.filter((r) => r.l.group === g).map((r) => `<tr class="click" data-lid="${r.l.id}"><td>${esc(r.l.name)}</td><td class="num">${r.bal > 0 ? fmtMoney(r.bal) : ''}</td><td class="num">${r.bal < 0 ? fmtMoney(-r.bal) : ''}</td></tr>`).join('')}`).join('')}
    </tbody><tfoot><tr><td>Grand total</td><td class="num">${fmtMoney(tb.dr)}</td><td class="num">${fmtMoney(tb.cr)}</td></tr></tfoot></table></div></div>
    ${Math.abs(tb.dr - tb.cr) > 0.01 ? `<div class="alert">Difference of ${fmtMoney(Math.abs(tb.dr - tb.cr))} – usually from opening balances. Check ledger opening balances.</div>` : '<div class="alert alert-ok">✓ Debit equals Credit – books are balanced.</div>'}</div>`;
  ctx.el.querySelector('[data-asof]').onchange = (e) => go(`accounts/tb?to=${e.target.value}`, { replace: true });
  ctx.el.querySelectorAll('[data-lid]').forEach((tr) => (tr.onclick = () => go(`accounts/ledger/${tr.dataset.lid}`)));
}

function twoCol(leftTitle, left, rightTitle, right, leftTotal, rightTotal) {
  const rows = (list) => list.map((r) => `<tr class="click" data-lid="${r.l.id}"><td>${esc(r.l.name)}<div class="muted">${esc(r.l.group)}</div></td><td class="num">${fmtMoney(r.amt)}</td></tr>`).join('');
  const side = (t, list, extra, total) => `<div class="card card-flush"><div class="card-head"><h3>${t}</h3></div><div class="table-wrap"><table class="table"><tbody>${rows(list)}${extra || ''}</tbody><tfoot><tr><td>Total</td><td class="num">${fmtMoney(total)}</td></tr></tfoot></table></div></div>`;
  return { side, rows };
}

export function profitLossView(ctx) {
  const { from, to } = getRange(ctx);
  ctx.title('Profit & Loss', { back: true });
  const pl = profitLoss(from, to);
  const { side } = twoCol();
  const profitRow = pl.net >= 0 ? `<tr><td class="strong ok">Net profit</td><td class="num strong ok">${fmtMoney(pl.net)}</td></tr>` : '';
  const lossRow = pl.net < 0 ? `<tr><td class="strong danger-t">Net loss</td><td class="num strong danger-t">${fmtMoney(-pl.net)}</td></tr>` : '';
  const total = Math.max(pl.totalIncome, pl.totalExpense);
  ctx.el.innerHTML = `<div class="stack">${rangeBar('accounts/pl', from, to)}
    <div class="kpis"><div class="kpi"><small>Income</small><b>${fmtMoney(pl.totalIncome)}</b></div><div class="kpi"><small>Expenses</small><b>${fmtMoney(pl.totalExpense)}</b></div>
    <div class="kpi"><small>${pl.net >= 0 ? 'Net profit' : 'Net loss'}</small><b class="${pl.net >= 0 ? 'ok' : 'danger-t'}">${fmtMoney(Math.abs(pl.net))}</b></div>
    <div class="kpi"><small>Margin</small><b>${pl.totalIncome ? Math.round((pl.net / pl.totalIncome) * 100) : 0}%</b></div></div>
    <div class="grid-2 grid-fit">
      ${side('Expenses (Dr)', pl.expense, profitRow, total)}
      ${side('Income (Cr)', pl.income, lossRow, total)}
    </div></div>`;
  wireRange(ctx);
  ctx.el.querySelectorAll('[data-lid]').forEach((tr) => (tr.onclick = () => go(`accounts/ledger/${tr.dataset.lid}?from=${from}&to=${to}`)));
}

export function balanceSheetView(ctx) {
  const asOf = ctx.query.to || todayStr();
  ctx.title('Balance Sheet', { back: true });
  const bs = balanceSheet(asOf);
  const { side } = twoCol();
  const plRow = `<tr><td class="strong">Profit & Loss A/c<div class="muted">${bs.profit >= 0 ? 'accumulated profit' : 'accumulated loss'}</div></td><td class="num strong">${fmtMoney(bs.profit)}</td></tr>`;
  const diffRow = Math.abs(bs.diff) > 0.01 ? `<tr><td class="warn-t">Difference in opening balances</td><td class="num warn-t">${fmtMoney(bs.diff)}</td></tr>` : '';
  ctx.el.innerHTML = `<div class="stack"><div class="row"><span class="muted">As on</span><input type="date" value="${asOf}" style="max-width:170px" data-asof></div>
    <div class="grid-2 grid-fit">
      ${side('Liabilities & Capital', bs.liabilities, plRow + diffRow, bs.totalLiabilities + bs.diff)}
      ${side('Assets', bs.assets, '', bs.totalAssets)}
    </div>
    <p class="muted">Customer balances appear under Sundry Debtors (to collect) or as advances. Add opening cash/bank and capital in Ledgers for a complete picture.</p></div>`;
  ctx.el.querySelector('[data-asof]').onchange = (e) => go(`accounts/bs?to=${e.target.value}`, { replace: true });
  ctx.el.querySelectorAll('[data-lid]').forEach((tr) => (tr.onclick = () => go(`accounts/ledger/${tr.dataset.lid}`)));
}

export function outstandingView(ctx) {
  ctx.title('Outstanding', { back: true });
  const all = receivables();
  const due = all.filter((r) => r.bal > 0), adv = all.filter((r) => r.bal < 0);
  const row = (r, remind) => {
    const c = r.l.customerId && get('customers', r.l.customerId);
    return `<div class="item"><div class="item-main"><a href="#/accounts/ledger/${r.l.id}"><b>${esc(r.l.name)}</b></a><div class="item-sub">${c?.babyName ? '👶 ' + esc(c.babyName) : ''}</div></div>
      <div class="item-side"><b class="${remind ? 'danger-t' : 'ok'}">${fmtMoney(Math.abs(r.bal))}</b>${remind && c?.phone ? `<button class="btn btn-sm btn-wa" data-remind="${c.id}" data-amt="${r.bal}">Remind</button>` : ''}</div></div>`;
  };
  ctx.el.innerHTML = `<div class="stack">
    <div class="kpis"><div class="kpi"><small>To collect</small><b class="danger-t">${fmtMoney(sum(due, (r) => r.bal))}</b><small>${due.length} customers</small></div>
    <div class="kpi"><small>Advances held</small><b class="ok">${fmtMoney(-sum(adv, (r) => r.bal))}</b><small>for upcoming shoots</small></div></div>
    <div class="card card-flush"><div class="card-head"><h3>Receivable (shoot done / invoiced)</h3></div><div class="list">${due.length ? due.map((r) => row(r, true)).join('') : emptyState('🎉', 'Nothing pending')}</div></div>
    <div class="card card-flush"><div class="card-head"><h3>Advances received for future shoots</h3></div><div class="list">${adv.length ? adv.map((r) => row(r, false)).join('') : emptyState('—', 'No advances')}</div></div>
  </div>`;
  ctx.el.querySelectorAll('[data-remind]').forEach((b) => (b.onclick = () => {
    const c = get('customers', b.dataset.remind);
    openLink(waLink(c.phone, paymentReminderText(c, Number(b.dataset.amt))));
  }));
}
