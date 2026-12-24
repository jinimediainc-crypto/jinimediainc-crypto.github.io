import { fmtDate, todayStr } from '../../core/dates.js';
import { confirmDialog, esc, formData, openSheet, options, toast } from '../../core/dom.js';
import { fmtMoney, sum } from '../../core/format.js';
import { refresh } from '../../core/router.js';
import { db, get } from '../../core/store.js';
import { GROUPS, L, ledgerName, modeLedger, natureOf, PAY_MODES, postVoucher, removeVoucher, VOUCHER_TYPES, voucherTotal } from '../../domain/accounts.js';
import { audit, can } from '../../domain/auth.js';
import { ledgerOptions, ledgerSheet } from './ledgers.js';
import { isCashBank } from './parts.js';

// ---------- quick expense ----------
export function expenseSheet(onDone) {
  const expLedgers = db.ledgers.filter((l) => GROUPS[l.group] === 'E' || l.group === 'Sundry Creditors' || l.key === 'drawings' || l.group === 'Fixed Assets');
  const body = `<form class="form">
    <label class="field"><span>Expense / paid to</span><select name="ledgerId">${options(expLedgers.map((l) => [l.id, `${l.name} · ${l.group}`]), L('misc'))}</select></label>
    <div class="grid-2">
      <label class="field"><span>Amount</span><input name="amount" type="number" inputmode="decimal" min="1" step="any" required></label>
      <label class="field"><span>Date</span><input name="date" type="date" value="${todayStr()}" required></label>
    </div>
    <label class="field"><span>Paid from</span><select name="mode">${options(PAY_MODES, 'cash')}</select></label>
    <label class="field"><span>Note</span><input name="narration" placeholder="e.g. Props for Christmas set"></label>
    <div class="btn-row"><button class="btn btn-primary">Save expense</button></div>
  </form>`;
  const sh = openSheet({ title: 'Add expense', body });
  const f = sh.el.querySelector('form');
  f.onsubmit = (e) => {
    e.preventDefault();
    const d = formData(f);
    try {
      const v = postVoucher({ type: 'Payment', date: d.date, narration: d.narration, lines: [{ ledgerId: d.ledgerId, dr: d.amount }, { ledgerId: modeLedger(d.mode), cr: d.amount }] });
      audit('expense.add', `#${v.no} · ₹${d.amount} · ${d.narration || ''}`, v.id);
      sh.close(); toast('Expense saved'); onDone ? onDone() : refresh();
    } catch (err) { toast(err.message, 'err'); }
  };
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
    const dr = sum(lines, (l) => l.dr), cr = sum(lines, (l) => l.cr);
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
    <div class="table-wrap mt-3"><table class="table"><thead><tr><th>Ledger</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead><tbody>
    ${v.lines.map((l) => `<tr><td>${esc(ledgerName(l.ledgerId))}</td><td class="num">${l.dr ? fmtMoney(l.dr) : ''}</td><td class="num">${l.cr ? fmtMoney(l.cr) : ''}</td></tr>`).join('')}
    </tbody><tfoot><tr><td>Total</td><td class="num">${fmtMoney(voucherTotal(v))}</td><td class="num">${fmtMoney(voucherTotal(v))}</td></tr></tfoot></table></div>
    ${v.auto ? `<div class="alert alert-info mt-3">Created automatically${booking ? ` from booking <a href="#/booking/${booking.id}">${esc(booking.no)}</a>` : doc ? ` from <a href="#/doc/${doc.id}">${esc(doc.no)}</a>` : v.ref?.payrollId ? ' from payroll' : ''}${pay?.receiptNo ? ` · receipt <a href="#/receipt/${src.id}/${pay.id}">${esc(pay.receiptNo)}</a>` : ''}. Change it there to keep everything in sync.</div>` : ''}
    <div class="btn-row">${v.auto ? `${pay ? `<a class="btn" href="#/receipt/${src.id}/${pay.id}">Receipt</a>` : ''}${booking ? `<a class="btn btn-primary" href="#/booking/${booking.id}">Open booking</a>` : doc ? `<a class="btn btn-primary" href="#/doc/${doc.id}">Open ${esc(doc.no)}</a>` : ''}` : can('accounts.edit') ? `<button class="btn btn-danger-ghost" data-del>Delete</button><span class="spacer"></span><button class="btn btn-primary" data-edit>Edit</button>` : ''}</div>` });
  sh.el.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => sh.close()));
  const ed = sh.el.querySelector('[data-edit]');
  if (ed) ed.onclick = () => { sh.close(); voucherSheet(v.type, v); };
  const del = sh.el.querySelector('[data-del]');
  if (del) del.onclick = async () => {
    if (await confirmDialog(`Delete ${v.type} voucher #${v.no}?`, { ok: 'Delete', danger: true })) { removeVoucher(v.id); audit('voucher.delete', `${v.type} #${v.no} · ₹${voucherTotal(v)} · ${v.narration || ''}`, v.id); sh.close(); toast('Deleted'); refresh(); }
  };
}
