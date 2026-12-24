import { fmtDate, todayStr } from '../../core/dates.js';
import { confirmDialog, esc, formData, openSheet, options, toast } from '../../core/dom.js';
import { fmtMoney } from '../../core/format.js';
import { go, refresh } from '../../core/router.js';
import { db, get } from '../../core/store.js';
import { modeLabel, PAY_MODES } from '../../domain/accounts.js';
import { can } from '../../domain/auth.js';
import { addDocPayment, deleteDoc, deleteDocPayment, DOC_TYPES, docAmounts, paperForDoc, partyName, partyPhone, saveDoc, setDocStatus } from '../../domain/documents.js';
import { emptyState } from '../../ui/kit.js';
import { paperButtons, paperHtml, wirePaperActions } from './paper.js';
import { settlementRows, summaryBox } from '../../ui/money.js';

// ---------- view ----------
export function docView(ctx) {
  const d = get('docs', ctx.params.id);
  if (!d) { ctx.title('Document', { back: true }); ctx.el.innerHTML = emptyState('🤷', 'Document not found'); return; }
  const T = DOC_TYPES[d.type];
  const m = paperForDoc(d);
  const a = docAmounts(d);
  const phone = partyPhone(d);
  const P = { quote: can('bookings.create'), sell: can('payments.receive'), cancel: can('payments.delete'), ledger: can('accounts.view') };
  ctx.title(d.no, { back: true });
  const plan = d.planId && get('plans', d.planId);
  const booking = d.bookingId && get('bookings', d.bookingId);
  const conv = d.convertedTo && get('docs', d.convertedTo);
  const src = d.fromDocId && get('docs', d.fromDocId);
  const links = [
    d.customerId && `<a href="#/customer/${d.customerId}">👶 ${esc(partyName(d))}</a>`,
    booking && `<a href="#/booking/${booking.id}">📸 ${esc(booking.no)}</a>`,
    plan && `<a href="#/customer/${plan.customerId}?tab=packages">🎟️ ${esc(plan.name)}</a>`,
    conv && `<a href="#/doc/${conv.id}">➡️ ${esc(conv.no)}</a>`,
    src && `<a href="#/doc/${src.id}">⬅️ from ${esc(src.no)}</a>`,
    d.voucherId && P.ledger && `<a href="#/accounts/daybook?date=${d.date}">📒 Sales voucher</a>`,
  ].filter(Boolean);
  const live = d.status !== 'cancelled';
  const btns = [];
  if (d.type === 'estimate') {
    if (P.quote && d.status !== 'converted') btns.push('<a class="btn btn-soft" data-edit>Edit</a>');
    if (P.quote && ['draft', 'sent'].includes(d.status)) btns.push('<button class="btn" data-st="accepted">✓ Accepted</button><button class="btn" data-st="declined">✗ Declined</button>');
    if (P.quote && d.status !== 'converted') btns.push(`<a class="btn btn-primary" href="#/bookings/new?customer=${d.customerId || ''}&estimate=${d.id}">📅 Book it</a>`);
    if (P.sell && d.status !== 'converted') btns.push(`<a class="btn" href="#/doc/new?type=invoice&from=${d.id}">🧾 Make invoice</a>`);
    if (P.quote && d.status !== 'converted') btns.push('<button class="btn btn-danger-ghost" data-del>Delete</button>');
  } else if (live) {
    if (d.type === 'invoice' && P.sell && a.balance > 0.5) btns.push('<button class="btn btn-primary" data-pay>₹ Receive payment</button>');
    if (P.sell && !plan) btns.push('<a class="btn btn-soft" data-edit>Edit</a>');
    if (P.cancel) btns.push('<button class="btn btn-danger-ghost" data-cancel>Cancel</button>');
  }
  ctx.el.innerHTML = `<div class="cols-2">
    <div class="stack">${paperHtml(m)}</div>
    <div class="stack">
      <div class="card">
        <div class="row"><span style="font-size:26px">${T.icon}</span><div class="item-main"><b>${esc(T.label)} ${esc(d.no)}</b><div class="item-sub">${esc(partyName(d))} · ${esc(fmtDate(d.date))}</div></div>
          <b class="num fs-20">${fmtMoney(a.total)}</b></div>
        ${d.type === 'invoice' && live ? summaryBox([['Paid', a.paid], ['Balance', Math.max(0, a.balance), { total: true }]], 'mt-2') : ''}
        ${links.length ? `<div class="links-row mt-3">${links.join('')}</div>` : ''}
        <div class="btn-row start">${btns.join('')}</div>
        <div class="btn-row start">${paperButtons(phone)}</div>
      </div>
      ${d.type === 'invoice' && (d.payments || []).length ? `<div class="card card-flush"><div class="card-head"><h3>Payments & receipts</h3></div><div class="list">
        ${d.payments.map((p) => `<div class="item"><div class="item-main"><b><a href="#/receipt/${d.id}/${p.id}">${esc(p.receiptNo || 'Receipt')}</a></b><div class="item-sub">${esc(fmtDate(p.date))} · ${esc(modeLabel(p.mode))}${p.ref ? ' · ' + esc(p.ref) : ''}</div></div><b class="num">${fmtMoney(p.amount)}</b>${P.cancel ? `<button class="icon-btn" data-delpay="${p.id}" aria-label="Delete payment">🗑</button>` : ''}</div>`).join('')}</div></div>` : ''}
    </div></div>`;
  wirePaperActions(ctx.el, m, phone, () => { if (d.type === 'estimate' && d.status === 'draft' && P.quote) { saveDoc({ ...d, status: 'sent' }); setTimeout(refresh, 300); } });
  const q = (s) => ctx.el.querySelector(s);
  if (q('[data-edit]')) q('[data-edit]').onclick = () => go(`doc/${d.id}/edit`);
  ctx.el.querySelectorAll('[data-st]').forEach((b) => (b.onclick = () => { setDocStatus(d, b.dataset.st); refresh(); }));
  if (q('[data-pay]')) q('[data-pay]').onclick = () => docPaymentSheet(d);
  if (q('[data-cancel]')) q('[data-cancel]').onclick = async () => {
    if (!(await confirmDialog(`Cancel ${d.no}? Its accounting entry is removed; the number is kept as cancelled.`, { ok: 'Cancel document', danger: true }))) return;
    try { setDocStatus(d, 'cancelled'); toast('Cancelled'); refresh(); } catch (err) { toast(err.message, 'err'); }
  };
  if (q('[data-del]')) q('[data-del]').onclick = async () => {
    if (await confirmDialog(`Delete estimate ${d.no}?`, { ok: 'Delete', danger: true })) { deleteDoc(d); toast('Deleted'); history.back(); }
  };
  ctx.el.querySelectorAll('[data-delpay]').forEach((b) => (b.onclick = async () => {
    if (await confirmDialog('Delete this payment? Its receipt and accounting entry are removed.', { ok: 'Delete', danger: true })) { deleteDocPayment(d, b.dataset.delpay); refresh(); }
  }));
}

export function docPaymentSheet(d, onDone) {
  const a = docAmounts(d);
  const s = db.settings;
  const sh = openSheet({ title: `Receive payment · ${d.no}`, body: `<form class="form">
    ${summaryBox(settlementRows(a))}
    <label class="field"><span>Amount received</span><input name="amount" type="number" inputmode="decimal" min="1" step="any" value="${Math.max(0, a.balance) || ''}" required></label>
    <label class="field"><span>Mode</span><select name="mode">${options(PAY_MODES, s.upiId ? 'upi' : 'cash')}</select></label>
    <div class="grid-2"><label class="field"><span>Date</span><input name="date" type="date" value="${todayStr()}"></label><label class="field"><span>Ref / UTR</span><input name="ref"></label></div>
    <div class="btn-row"><button class="btn btn-primary">Save payment</button></div></form>` });
  const f = sh.el.querySelector('form');
  f.onsubmit = (e) => {
    e.preventDefault();
    try { const p = addDocPayment(d, formData(f)); sh.close(); toast(`Saved · ${p.receiptNo}`); onDone ? onDone() : refresh(); } catch (err) { toast(err.message, 'err'); }
  };
}
