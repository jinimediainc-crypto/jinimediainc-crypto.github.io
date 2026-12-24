import { db, get, upsert, remove } from '../store.js';
import { esc, fmtMoney, fmtDate, fmtDateShort, todayStr, monthKey, monthStart, monthEnd, openSheet, formData, toast, confirmDialog, options, num, round2, csv, download, emptyState, addMonths } from '../util.js';
import { GROUPS, NATURE_LABEL, VOUCHER_TYPES, ledgerName, natureOf, postVoucher, removeVoucher, voucherTotal, particulars, ledgerBalance, ledgerStatement, trialBalance, profitLoss, balanceSheet, receivables, cashBankSummary, L } from '../accounts.js';
import { waLink, openLink } from '../notify.js';
import { expenseSheet } from './common.js';
import { go, refresh } from '../nav.js';
import { can, audit } from '../auth.js';

const drcr = (bal) => (Math.abs(bal) < 0.005 ? fmtMoney(0) : `${fmtMoney(Math.abs(bal))} ${bal > 0 ? 'Dr' : 'Cr'}`);
const isCashBank = (l) => l.group === 'Cash-in-Hand' || l.group === 'Bank Accounts';

function fy(date = todayStr()) {
  const [y, m] = date.split('-').map(Number);
  const s = m >= 4 ? y : y - 1;
  return { from: `${s}-04-01`, to: `${s + 1}-03-31` };
}

function rangeBar(path, from, to) {
  const ym = monthKey(todayStr());
  const lm = addMonths(`${ym}-01`, -1).slice(0, 7);
  const f = fy();
  const presets = [['This month', monthStart(ym), monthEnd(ym)], ['Last month', monthStart(lm), monthEnd(lm)], ['This FY', f.from, f.to]];
  return `<div class="row-wrap" data-range="${esc(path)}">
    <div class="seg">${presets.map(([l, a, b]) => `<button data-from="${a}" data-to="${b}" class="${a === from && b === to ? 'on' : ''}">${l}</button>`).join('')}</div>
    <input type="date" name="from" value="${esc(from)}" style="max-width:160px"> <span class="muted">to</span> <input type="date" name="to" value="${esc(to)}" style="max-width:160px">
  </div>`;
}
function wireRange(ctx) {
  const bar = ctx.el.querySelector('[data-range]');
  if (!bar) return;
  const path = bar.dataset.range;
  const nav = (a, b) => go(`${path}?from=${a}&to=${b}`, { replace: true });
  bar.querySelectorAll('[data-from]').forEach((b) => (b.onclick = () => nav(b.dataset.from, b.dataset.to)));
  bar.querySelectorAll('input').forEach((i) => (i.onchange = () => nav(bar.querySelector('[name=from]').value, bar.querySelector('[name=to]').value)));
}
function getRange(ctx) {
  const ym = monthKey(todayStr());
  return { from: ctx.query.from || monthStart(ym), to: ctx.query.to || monthEnd(ym) };
}

function shortcuts(ctx) {
  const onKey = (e) => {
    if (document.querySelector('.sheet-wrap')) return;
    const map = { F4: 'Contra', F5: 'Payment', F6: 'Receipt', F7: 'Journal', F8: 'Sales' };
    if (map[e.key] && can('accounts.edit')) { e.preventDefault(); voucherSheet(map[e.key]); }
  };
  document.addEventListener('keydown', onKey);
  return () => document.removeEventListener('keydown', onKey);
}

// ---------- gateway ----------
export function accountsHome(ctx) {
  ctx.title('Accounts', { actions: `<a class="btn btn-sm btn-ghost" href="#/help#accounts">How it works</a>` });
  const ym = monthKey(todayStr());
  const pl = profitLoss(monthStart(ym), monthEnd(ym));
  const cb = cashBankSummary();
  const due = receivables().filter((r) => r.bal > 0).reduce((s, r) => s + r.bal, 0);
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

function voucherTable(list, { ledgerId = null } = {}) {
  return `<div class="table-wrap"><table class="table"><thead><tr><th>Date</th><th>Particulars</th><th>Type</th><th class="num">No</th><th class="num">Amount</th></tr></thead><tbody>
    ${list.map((v) => `<tr class="click" data-vid="${v.id}"><td class="nowrap">${esc(fmtDateShort(v.date))}</td><td>${esc(particulars(v, ledgerId))}${v.narration ? `<div class="muted">${esc(v.narration)}</div>` : ''}</td><td>${esc(v.type)}${v.auto ? ' <span class="badge">auto</span>' : ''}</td><td class="num">${v.no}</td><td class="num">${fmtMoney(voucherTotal(v))}</td></tr>`).join('')}
  </tbody></table></div>`;
}
function wireVoucherRows(el) {
  el.querySelectorAll('[data-vid]').forEach((tr) => (tr.onclick = () => voucherView(get('vouchers', tr.dataset.vid))));
}

// ---------- day book ----------
export function dayBook(ctx) {
  const { from, to } = getRange(ctx);
  const type = ctx.query.type || '';
  const actions = ctx.title('Day Book', { back: true, actions: `<button class="btn btn-sm btn-ghost" data-csv>⬇ CSV</button>` });
  const list = db.vouchers.filter((v) => v.date >= from && v.date <= to && (!type || v.type === type)).sort((a, b) => (a.date + a.createdAt).localeCompare(b.date + b.createdAt));
  const totals = Object.keys(VOUCHER_TYPES).map((t) => [t, round2(list.filter((v) => v.type === t).reduce((s, v) => s + voucherTotal(v), 0))]).filter((x) => x[1]);
  ctx.el.innerHTML = `<div class="stack">${rangeBar('accounts/daybook', from, to)}
    <div class="seg">${[['', 'All'], ...Object.keys(VOUCHER_TYPES).map((t) => [t, t])].map(([k, l]) => `<button data-type="${k}" class="${k === type ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="row-wrap">${totals.map(([t, a]) => `<span class="badge">${t}: ${fmtMoney(a)}</span>`).join('')}</div>
    <div class="card card-flush">${list.length ? voucherTable(list) : emptyState('📖', 'No vouchers in this period')}</div></div>`;
  wireRange(ctx);
  wireVoucherRows(ctx.el);
  ctx.el.querySelectorAll('[data-type]').forEach((b) => (b.onclick = () => go(`accounts/daybook?from=${from}&to=${to}&type=${b.dataset.type}`, { replace: true })));
  actions.querySelector('[data-csv]').onclick = () => {
    const rows = [['Date', 'Voucher Type', 'Voucher No', 'Ledger', 'Debit', 'Credit', 'Narration']];
    list.forEach((v) => v.lines.forEach((l) => rows.push([v.date, v.type, v.no, ledgerName(l.ledgerId), l.dr || '', l.cr || '', v.narration || ''])));
    download(`daybook_${from}_${to}.csv`, csv(rows), 'text/csv');
  };
  return shortcuts(ctx);
}

// ---------- ledgers ----------
export function ledgersList(ctx) {
  const actions = ctx.title('Ledgers', { back: true, actions: can('accounts.edit') ? `<button class="btn btn-sm btn-primary" data-add>＋ Ledger</button>` : '' });
  actions.querySelector('[data-add]') && (actions.querySelector('[data-add]').onclick = () => ledgerSheet());
  const byNature = { A: [], L: [], I: [], E: [] };
  db.ledgers.forEach((l) => byNature[natureOf(l)].push({ l, bal: ledgerBalance(l.id, { to: todayStr() }) }));
  ctx.el.innerHTML = `<div class="stack">${Object.entries(byNature).map(([n, rows]) => {
    if (!rows.length) return '';
    const groups = [...new Set(rows.map((r) => r.l.group))].sort();
    return `<div class="card card-flush"><div class="card-head"><h3>${NATURE_LABEL[n]}</h3></div><div class="table-wrap"><table class="table"><tbody>
      ${groups.map((g) => `<tr class="grp"><td colspan="2">${esc(g)}</td></tr>${rows.filter((r) => r.l.group === g).sort((a, b) => a.l.name.localeCompare(b.l.name)).map((r) => `<tr class="click" data-lid="${r.l.id}"><td>${esc(r.l.name)}</td><td class="num">${drcr(r.bal)}</td></tr>`).join('')}`).join('')}
    </tbody></table></div></div>`;
  }).join('')}</div>`;
  ctx.el.querySelectorAll('[data-lid]').forEach((tr) => (tr.onclick = () => go(`accounts/ledger/${tr.dataset.lid}`)));
}

export function ledgerView(ctx) {
  const l = get('ledgers', ctx.params.id);
  if (!l) { ctx.title('Ledger', { back: true }); ctx.el.innerHTML = emptyState('🤷', 'Ledger not found'); return; }
  const f = fy();
  const from = ctx.query.from || f.from, to = ctx.query.to || todayStr();
  const actions = ctx.title(l.name, { back: true, actions: can('accounts.edit') ? `<button class="btn btn-sm btn-ghost" data-edit>Edit</button>` : '' });
  actions.querySelector('[data-edit]') && (actions.querySelector('[data-edit]').onclick = () => ledgerSheet(l));
  const st = ledgerStatement(l.id, from, to);
  const cust = l.customerId && get('customers', l.customerId);
  ctx.el.innerHTML = `<div class="stack">
    <div class="row-wrap"><span class="badge badge-primary">${esc(l.group)}</span>${cust ? `<a class="btn btn-sm btn-ghost" href="#/customer/${cust.id}">Customer profile ›</a>` : ''}</div>
    ${rangeBar(`accounts/ledger/${l.id}`, from, to)}
    <div class="card card-flush"><div class="table-wrap"><table class="table"><thead><tr><th>Date</th><th>Particulars</th><th>Vch</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th></tr></thead><tbody>
      <tr><td></td><td class="strong">Opening balance</td><td></td><td></td><td></td><td class="num">${drcr(st.opening)}</td></tr>
      ${st.rows.map((r) => `<tr class="click" data-vid="${r.v.id}"><td class="nowrap">${esc(fmtDateShort(r.v.date))}</td><td>${esc(particulars(r.v, l.id))}${r.v.narration ? `<div class="muted">${esc(r.v.narration)}</div>` : ''}</td><td class="nowrap">${esc(r.v.type)} ${r.v.no}</td><td class="num">${r.dr ? fmtMoney(r.dr) : ''}</td><td class="num">${r.cr ? fmtMoney(r.cr) : ''}</td><td class="num">${drcr(r.running)}</td></tr>`).join('')}
    </tbody><tfoot><tr><td></td><td>Closing balance</td><td></td><td class="num">${fmtMoney(st.rows.reduce((s, r) => s + r.dr, 0))}</td><td class="num">${fmtMoney(st.rows.reduce((s, r) => s + r.cr, 0))}</td><td class="num">${drcr(st.closing)}</td></tr></tfoot></table></div></div>
    ${cust && st.closing > 0.5 && cust.phone ? `<button class="btn btn-wa" data-remind>Send payment reminder (${fmtMoney(st.closing)})</button>` : ''}
  </div>`;
  wireRange(ctx);
  wireVoucherRows(ctx.el);
  const r = ctx.el.querySelector('[data-remind]');
  if (r) r.onclick = () => openLink(waLink(cust.phone, paymentReminderText(cust, st.closing)));
  return shortcuts(ctx);
}

function paymentReminderText(c, amt) {
  const s = db.settings;
  return `Hi ${c.name}, a gentle reminder that ${fmtMoney(amt)} is pending with ${s.studioName}.${s.upiId ? `\nUPI: ${s.upiId}` : ''}\nThank you! 🙏`;
}

export function ledgerSheet(l = null) {
  const x = l || { name: '', group: 'Indirect Expenses', opening: 0, openingType: 'Dr' };
  const sh = openSheet({ title: l ? 'Edit ledger' : 'Create ledger', body: `<form class="form">
    <label class="field"><span>Ledger name *</span><input name="name" value="${esc(x.name)}" required ${x.customerId ? 'readonly' : ''}></label>
    <label class="field"><span>Under group</span><select name="group" ${x.system || x.customerId || x.staffId ? 'disabled' : ''}>${options(Object.keys(GROUPS).map((g) => [g, `${g} (${NATURE_LABEL[GROUPS[g]]})`]), x.group)}</select></label>
    <div class="grid-2"><label class="field"><span>Opening balance</span><input name="opening" type="number" min="0" step="any" value="${esc(x.opening || 0)}"></label>
    <label class="field"><span>Dr / Cr</span><select name="openingType">${options([['Dr', 'Dr (asset / we receive)'], ['Cr', 'Cr (liability / we owe)']], x.openingType || 'Dr')}</select></label></div>
    <p class="muted">Tip: enter opening cash in hand, bank balance and capital when you start, so the Balance Sheet matches.</p>
    <div class="btn-row">${l && !l.system ? '<button type="button" class="btn btn-danger-ghost" data-del>Delete</button><span class="spacer"></span>' : ''}<button class="btn btn-primary">Save</button></div></form>` });
  const f = sh.el.querySelector('form');
  f.onsubmit = (e) => {
    e.preventDefault();
    const d = formData(f);
    if (!d.name && !x.customerId) return toast('Name required', 'err');
    upsert('ledgers', { ...x, ...d, group: d.group || x.group, opening: num(d.opening) });
    sh.close(); toast('Ledger saved'); refresh();
  };
  const del = sh.el.querySelector('[data-del]');
  if (del) del.onclick = async () => {
    if (db.vouchers.some((v) => v.lines.some((ln) => ln.ledgerId === l.id))) return toast('Ledger has entries – cannot delete', 'err');
    if (await confirmDialog(`Delete ledger “${l.name}”?`, { ok: 'Delete', danger: true })) { remove('ledgers', l.id); sh.close(); go('accounts/ledgers', { replace: true }); }
  };
}

// ---------- vouchers ----------
function ledgerOptions(filter, selected) {
  const list = db.ledgers.filter(filter).sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
  const groups = [...new Set(list.map((l) => l.group))];
  return groups.map((g) => `<optgroup label="${esc(g)}">${list.filter((l) => l.group === g).map((l) => `<option value="${l.id}" ${l.id === selected ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</optgroup>`).join('');
}

export function voucherSheet(type, v = null) {
  if (type === 'Journal' || (v && v.lines.length > 2)) return journalSheet(v);
  const cfg = {
    Receipt: { a: 'Received from (Cr)', b: 'Deposited into (Dr)', fa: (l) => !isCashBank(l), fb: isCashBank, da: L('sales'), db: L('cash') },
    Payment: { a: 'Paid to / for (Dr)', b: 'Paid from (Cr)', fa: (l) => !isCashBank(l), fb: isCashBank, da: L('misc'), db: L('cash') },
    Contra: { a: 'Transfer to (Dr)', b: 'Transfer from (Cr)', fa: isCashBank, fb: isCashBank, da: L('bank'), db: L('cash') },
    Sales: { a: 'Sales ledger (Cr)', b: 'Party / customer (Dr)', fa: (l) => natureOf(l) === 'I', fb: (l) => l.group === 'Sundry Debtors' || isCashBank(l), da: L('addons'), db: L('cash') },
  }[type];
  // a = "particular" ledger, b = cash/bank or party side
  const drSideIsA = type === 'Payment' || type === 'Contra';
  let la = cfg.da, lb = cfg.db, amt = '';
  if (v) {
    const dr = v.lines.find((x) => x.dr), cr = v.lines.find((x) => x.cr);
    la = drSideIsA ? dr?.ledgerId : cr?.ledgerId;
    lb = drSideIsA ? cr?.ledgerId : dr?.ledgerId;
    amt = voucherTotal(v);
  }
  const sh = openSheet({ title: `${v ? 'Edit' : 'New'} ${type} voucher${v ? ` #${v.no}` : ''}`, body: `<form class="form">
    <p class="muted">${esc(VOUCHER_TYPES[type].desc)}</p>
    <label class="field"><span>${cfg.a}</span><select name="a">${ledgerOptions(cfg.fa, la)}</select></label>
    <label class="field"><span>${cfg.b}</span><select name="b">${ledgerOptions(cfg.fb, lb)}</select></label>
    <div class="grid-2"><label class="field"><span>Amount</span><input name="amount" type="number" min="0.01" step="any" inputmode="decimal" value="${esc(amt)}" required></label>
    <label class="field"><span>Date</span><input name="date" type="date" value="${esc(v?.date || todayStr())}" required></label></div>
    <label class="field"><span>Narration</span><input name="narration" value="${esc(v?.narration || '')}"></label>
    <div class="btn-row"><button type="button" class="btn btn-ghost" data-newledger>＋ New ledger</button><span class="spacer"></span><button class="btn btn-primary">Save</button></div></form>` });
  const f = sh.el.querySelector('form');
  sh.el.querySelector('[data-newledger]').onclick = () => ledgerSheet();
  f.onsubmit = (e) => {
    e.preventDefault();
    const d = formData(f);
    if (d.a === d.b) return toast('Choose two different ledgers', 'err');
    const lines = drSideIsA
      ? [{ ledgerId: d.a, dr: d.amount }, { ledgerId: d.b, cr: d.amount }]
      : [{ ledgerId: d.b, dr: d.amount }, { ledgerId: d.a, cr: d.amount }];
    try { const sv = postVoucher({ ...(v || {}), type, date: d.date, narration: d.narration, lines }); audit(v ? 'voucher.edit' : 'voucher.create', `${type} #${sv.no} · ₹${d.amount} · ${d.narration || ''}`, sv.id); sh.close(); toast(`${type} saved`); refresh(); }
    catch (err) { toast(err.message, 'err'); }
  };
}

function journalSheet(v = null) {
  const lines = v ? v.lines.map((l) => ({ ...l })) : [{ ledgerId: '', dr: '', cr: '' }, { ledgerId: '', dr: '', cr: '' }];
  const sh = openSheet({ title: v ? `${v.type} #${v.no}` : 'New Journal voucher', wide: true, body: `<form class="form">
    <div class="table-wrap"><table class="table"><thead><tr><th>Ledger</th><th class="num">Debit</th><th class="num">Credit</th><th></th></tr></thead><tbody data-lines></tbody>
    <tfoot><tr><td><button type="button" class="btn btn-sm btn-ghost" data-addline>＋ Line</button></td><td class="num" data-tdr></td><td class="num" data-tcr></td><td></td></tr></tfoot></table></div>
    <div class="grid-2"><label class="field"><span>Date</span><input name="date" type="date" value="${esc(v?.date || todayStr())}"></label>
    <label class="field"><span>Narration</span><input name="narration" value="${esc(v?.narration || '')}"></label></div>
    <div class="btn-row"><button class="btn btn-primary">Save</button></div></form>` });
  const body = sh.el.querySelector('[data-lines]');
  const draw = () => {
    body.innerHTML = lines.map((l, i) => `<tr><td><select data-i="${i}" data-k="ledgerId"><option value="">— select —</option>${ledgerOptions(() => true, l.ledgerId)}</select></td>
      <td><input data-i="${i}" data-k="dr" type="number" step="any" min="0" value="${esc(l.dr || '')}" style="min-width:90px"></td>
      <td><input data-i="${i}" data-k="cr" type="number" step="any" min="0" value="${esc(l.cr || '')}" style="min-width:90px"></td>
      <td><button type="button" class="icon-btn" data-rm="${i}" aria-label="Remove">✕</button></td></tr>`).join('');
    body.querySelectorAll('[data-k]').forEach((el) => (el.oninput = el.onchange = () => { lines[el.dataset.i][el.dataset.k] = el.value; totals(); }));
    body.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = () => { if (lines.length > 2) { lines.splice(b.dataset.rm, 1); draw(); } }));
    totals();
  };
  const totals = () => {
    const dr = round2(lines.reduce((s, l) => s + num(l.dr), 0)), cr = round2(lines.reduce((s, l) => s + num(l.cr), 0));
    sh.el.querySelector('[data-tdr]').textContent = fmtMoney(dr);
    sh.el.querySelector('[data-tcr]').innerHTML = `${fmtMoney(cr)}${dr !== cr ? ' <span class="danger-t">≠</span>' : ''}`;
  };
  draw();
  sh.el.querySelector('[data-addline]').onclick = () => { lines.push({ ledgerId: '', dr: '', cr: '' }); draw(); };
  sh.el.querySelector('form').onsubmit = (e) => {
    e.preventDefault();
    const f = e.target;
    try { const sv = postVoucher({ ...(v || {}), type: v?.type || 'Journal', date: f.date.value, narration: f.narration.value, lines }); audit(v ? 'voucher.edit' : 'voucher.create', `${sv.type} #${sv.no} · ₹${voucherTotal(sv)}`, sv.id); sh.close(); toast('Voucher saved'); refresh(); }
    catch (err) { toast(err.message, 'err'); }
  };
}

export function voucherView(v) {
  if (!v) return;
  const booking = v.ref?.bookingId && get('bookings', v.ref.bookingId);
  const doc = v.ref?.docId && get('docs', v.ref.docId);
  const src = booking || doc;
  const pay = v.ref?.paymentId && src && (src.payments || []).find((p) => p.id === v.ref.paymentId);
  const sh = openSheet({ title: `${v.type} voucher #${v.no}`, body: `
    <dl class="kv"><dt>Date</dt><dd>${esc(fmtDate(v.date))}</dd>${v.narration ? `<dt>Narration</dt><dd>${esc(v.narration)}</dd>` : ''}</dl>
    <div class="table-wrap" style="margin-top:12px"><table class="table"><thead><tr><th>Ledger</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead><tbody>
    ${v.lines.map((l) => `<tr><td>${esc(ledgerName(l.ledgerId))}</td><td class="num">${l.dr ? fmtMoney(l.dr) : ''}</td><td class="num">${l.cr ? fmtMoney(l.cr) : ''}</td></tr>`).join('')}
    </tbody><tfoot><tr><td>Total</td><td class="num">${fmtMoney(voucherTotal(v))}</td><td class="num">${fmtMoney(voucherTotal(v))}</td></tr></tfoot></table></div>
    ${v.auto ? `<div class="alert alert-info" style="margin-top:12px">Created automatically${booking ? ` from booking <a href="#/booking/${booking.id}">${esc(booking.no)}</a>` : doc ? ` from <a href="#/doc/${doc.id}">${esc(doc.no)}</a>` : v.ref?.payrollId ? ' from payroll' : ''}${pay?.receiptNo ? ` · receipt <a href="#/receipt/${src.id}/${pay.id}">${esc(pay.receiptNo)}</a>` : ''}. Change it there to keep everything in sync.</div>` : ''}
    <div class="btn-row">${v.auto ? `${pay ? `<a class="btn" href="#/receipt/${src.id}/${pay.id}">Receipt</a>` : ''}${booking ? `<a class="btn btn-primary" href="#/booking/${booking.id}">Open booking</a>` : doc ? `<a class="btn btn-primary" href="#/doc/${doc.id}">Open ${esc(doc.no)}</a>` : ''}` : can('accounts.edit') ? `<button class="btn btn-danger-ghost" data-del>Delete</button><span class="spacer"></span><button class="btn btn-primary" data-edit>Edit</button>` : ''}</div>` });
  sh.el.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => sh.close()));
  const ed = sh.el.querySelector('[data-edit]');
  if (ed) ed.onclick = () => { sh.close(); voucherSheet(v.type, v); };
  const del = sh.el.querySelector('[data-del]');
  if (del) del.onclick = async () => {
    if (await confirmDialog(`Delete ${v.type} voucher #${v.no}?`, { ok: 'Delete', danger: true })) { removeVoucher(v.id); audit('voucher.delete', `${v.type} #${v.no} · ₹${voucherTotal(v)} · ${v.narration || ''}`, v.id); sh.close(); toast('Deleted'); refresh(); }
  };
}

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
    <div class="grid-2" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr))">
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
    <div class="grid-2" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr))">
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
    <div class="kpis"><div class="kpi"><small>To collect</small><b class="danger-t">${fmtMoney(due.reduce((s, r) => s + r.bal, 0))}</b><small>${due.length} customers</small></div>
    <div class="kpi"><small>Advances held</small><b class="ok">${fmtMoney(-adv.reduce((s, r) => s + r.bal, 0))}</b><small>for upcoming shoots</small></div></div>
    <div class="card card-flush"><div class="card-head"><h3>Receivable (shoot done / invoiced)</h3></div><div class="list">${due.length ? due.map((r) => row(r, true)).join('') : emptyState('🎉', 'Nothing pending')}</div></div>
    <div class="card card-flush"><div class="card-head"><h3>Advances received for future shoots</h3></div><div class="list">${adv.length ? adv.map((r) => row(r, false)).join('') : emptyState('—', 'No advances')}</div></div>
  </div>`;
  ctx.el.querySelectorAll('[data-remind]').forEach((b) => (b.onclick = () => {
    const c = get('customers', b.dataset.remind);
    openLink(waLink(c.phone, paymentReminderText(c, Number(b.dataset.amt))));
  }));
}
