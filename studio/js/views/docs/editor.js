import { todayStr } from '../../core/dates.js';
import { esc, formData, options, toast } from '../../core/dom.js';
import { fmtMoney, num } from '../../core/format.js';
import { go } from '../../core/router.js';
import { db, get } from '../../core/store.js';
import { PAY_MODES } from '../../domain/accounts.js';
import { can } from '../../domain/auth.js';
import { addDocPayment, DOC_TYPES, docAmounts, inWords, ITEM_KINDS, newDoc, saveDoc } from '../../domain/documents.js';
import { customerPicker, resolveCustomer } from '../../ui/customerPicker.js';
import { emptyState } from '../../ui/kit.js';
import { moneyRows, taxRows } from '../../ui/money.js';
import { onSeg, seg } from '../../ui/seg.js';

// ---------- editor ----------
const QUICK_ITEMS = () => [
  ...db.packages.filter((p) => p.active && p.type !== 'per_photo').slice(0, 6).map((p) => ({ desc: p.name, rate: p.price, kind: 'photo', packageId: p.id, label: `🎁 ${p.name}` })),
  { desc: 'Extra edited photo', rate: db.settings.perPhotoPrice, kind: 'photo', label: `📷 Extra photo ${fmtMoney(db.settings.perPhotoPrice)}` },
  { desc: 'Photo album', rate: '', kind: 'product', label: '📔 Album' },
  { desc: 'Photo frame', rate: '', kind: 'product', label: '🖼️ Frame' },
  { desc: 'Prints', rate: '', kind: 'product', label: '🖨️ Prints' },
  { desc: 'All soft copies (pendrive / Drive)', rate: '', kind: 'product', label: '💾 Soft copies' },
];

export function docEditor(ctx) {
  const editing = ctx.params.id ? get('docs', ctx.params.id) : null;
  if (ctx.params.id && !editing) { ctx.title('Document', { back: true }); ctx.el.innerHTML = emptyState('🤷', 'Document not found'); return; }
  const from = ctx.query.from ? get('docs', ctx.query.from) : null;
  const type = editing?.type || (DOC_TYPES[ctx.query.type] && ctx.query.type !== 'receipt' ? ctx.query.type : 'estimate');
  if (!can(type === 'estimate' ? 'bookings.create' : 'payments.receive')) { ctx.title('Document', { back: true }); ctx.el.innerHTML = emptyState('🔒', 'No access', 'Your role cannot create this document.'); return; }
  const d = editing ? structuredClone(editing) : newDoc(type, from ? { customerId: from.customerId, items: structuredClone(from.items), discount: from.discount, gstRate: from.gstRate, notes: from.notes, fromDocId: from.id } : { customerId: ctx.query.customer || null });
  if (!d.items.length) d.items.push({ id: 'n1', desc: '', qty: 1, rate: '', kind: 'photo' });
  d.items.forEach((i, n) => (i.id = i.id || `i${n}`));
  const st = { customerId: d.customerId, newName: d.walkin?.name || '', newPhone: d.walkin?.phone || '' };
  const T = DOC_TYPES[type];
  ctx.title(editing ? `Edit ${editing.no}` : `New ${T.label.toLowerCase()}`, { back: true });

  ctx.el.innerHTML = `<form class="cols-2" novalidate>
    <div class="stack">
      <div class="card"><div class="card-head"><h3>${type === 'cashmemo' ? 'Customer (optional)' : 'Customer'}</h3></div><div data-cust></div></div>
      <div class="card"><div class="card-head"><h3>Items</h3></div>
        <div class="doc-lines" data-lines></div>
        <div class="row-wrap mt-3"><button type="button" class="btn btn-sm btn-soft" data-addline>＋ Add item</button></div>
        <div class="row-wrap mt-3">${QUICK_ITEMS().map((q, i) => `<button type="button" class="chip" data-quick="${i}">${esc(q.label)}</button>`).join('')}</div>
      </div>
      <div class="card"><label class="field"><span>Note on the ${T.label.toLowerCase()} (optional)</span><textarea name="notes" rows="2" placeholder="${type === 'estimate' ? 'Theme, props, delivery time…' : 'Order details…'}">${esc(d.notes || '')}</textarea></label></div>
    </div>
    <div class="stack">
      <div class="card form">
        <div class="grid-2"><label class="field"><span>Date</span><input type="date" name="date" value="${esc(d.date)}" required></label>
        ${type === 'estimate' ? `<label class="field"><span>Valid till</span><input type="date" name="validTill" value="${esc(d.validTill || '')}"></label>` : '<span></span>'}</div>
        <div class="grid-2"><label class="field"><span>Discount (₹)</span><input type="number" name="discount" min="0" inputmode="decimal" value="${esc(d.discount || '')}"></label>
        <label class="field"><span>GST %</span><input type="number" name="gstRate" min="0" max="28" step="0.01" inputmode="decimal" value="${esc(d.gstRate || 0)}"></label></div>
        ${type === 'cashmemo' ? `<div class="field"><span>Paid by</span>${seg('mode', PAY_MODES, d.mode)}</div>
          <label class="field"><span>Ref / UTR (optional)</span><input name="ref" value="${esc(d.ref || '')}"></label>` : ''}
        ${type === 'invoice' && !editing ? `<div class="grid-2"><label class="field"><span>Received now (₹)</span><input type="number" name="paidNow" min="0" inputmode="decimal" placeholder="0"></label>
          <label class="field"><span>Mode</span><select name="paidMode">${options(PAY_MODES, db.settings.upiId ? 'upi' : 'cash')}</select></label></div>` : ''}
        <div class="summary-box" data-sum></div>
        <div class="muted" data-words></div>
        <div class="btn-row"><button type="button" class="btn btn-ghost" data-cancel>Cancel</button><button class="btn btn-primary">${editing ? 'Save changes' : type === 'cashmemo' ? 'Save cash memo (paid)' : `Save ${T.label.toLowerCase()}`}</button></div>
        <p class="muted">${type === 'estimate' ? 'Estimates do not touch your accounts.' : type === 'cashmemo' ? 'Posts a Sales entry straight to Cash / UPI / Bank.' : 'Posts a Sales entry to the customer’s account; payments are adjusted against it.'}</p>
      </div>
    </div>
  </form>`;
  const f = ctx.el.querySelector('form');
  const $ = (s) => ctx.el.querySelector(s);
  customerPicker($('[data-cust]'), st, { walkin: type === 'cashmemo' });

  const lineHtml = (i) => `<div class="doc-line" data-id="${i.id}">
      <input data-f="desc" value="${esc(i.desc)}" placeholder="Description" aria-label="Description">
      <input data-f="qty" type="number" min="0" step="any" inputmode="decimal" value="${esc(i.qty ?? 1)}" aria-label="Quantity">
      <input data-f="rate" type="number" min="0" step="any" inputmode="decimal" value="${esc(i.rate)}" placeholder="Rate ₹" aria-label="Rate">
      <button type="button" class="icon-btn" data-rm aria-label="Remove item">×</button>
      <select data-f="kind" class="kind" aria-label="Sales ledger">${options(Object.entries(ITEM_KINDS).map(([k, v]) => [k, v.label]), i.kind || 'photo')}</select>
    </div>`;
  const drawLines = () => {
    $('[data-lines]').innerHTML = d.items.map(lineHtml).join('');
    $('[data-lines]').querySelectorAll('.doc-line').forEach((row) => {
      const it = d.items.find((x) => x.id === row.dataset.id);
      row.querySelectorAll('[data-f]').forEach((inp) => (inp.oninput = inp.onchange = () => { it[inp.dataset.f] = inp.value; drawTotals(); }));
      row.querySelector('[data-rm]').onclick = () => { d.items = d.items.filter((x) => x !== it); if (!d.items.length) d.items.push({ id: 'n' + Date.now(), desc: '', qty: 1, rate: '', kind: 'photo' }); drawLines(); drawTotals(); };
    });
  };
  const drawTotals = () => {
    const a = docAmounts({ ...d, type, discount: f.discount.value, gstRate: f.gstRate.value, payments: d.payments || [] });
    $('[data-sum]').innerHTML = moneyRows([['Subtotal', a.subtotal], ...taxRows(a), ['Total', a.total, { total: true }]]);
    $('[data-words]').textContent = a.total ? inWords(a.total) : '';
  };
  drawLines(); drawTotals();
  $('[data-addline]').onclick = () => { d.items.push({ id: 'n' + Date.now(), desc: '', qty: 1, rate: '', kind: 'photo' }); drawLines(); drawTotals(); $('[data-lines] .doc-line:last-child input').focus(); };
  ctx.el.querySelectorAll('[data-quick]').forEach((b) => (b.onclick = () => {
    const q = QUICK_ITEMS()[Number(b.dataset.quick)];
    const blank = d.items.find((x) => !String(x.desc).trim() && !num(x.rate));
    const item = { id: 'n' + Date.now(), desc: q.desc, qty: 1, rate: q.rate, kind: q.kind, packageId: q.packageId };
    if (blank) Object.assign(blank, item, { id: blank.id }); else d.items.push(item);
    drawLines(); drawTotals();
    if (q.rate === '') $(`[data-lines] .doc-line[data-id="${(blank || item).id}"] [data-f=rate]`)?.focus();
  }));
  f.discount.oninput = drawTotals; f.gstRate.oninput = drawTotals;
  onSeg(ctx.el, 'mode', (v) => { d.mode = v; });
  $('[data-cancel]').onclick = () => history.back();

  f.onsubmit = (e) => {
    e.preventDefault();
    try {
      const v = formData(f);
      d.customerId = resolveCustomer(st, { required: type !== 'cashmemo' });
      d.walkin = d.customerId ? null : { name: String(st.newName || '').trim(), phone: '' };
      Object.assign(d, { date: v.date || todayStr(), discount: num(v.discount), gstRate: num(v.gstRate), notes: v.notes || '' });
      if (type === 'estimate') d.validTill = v.validTill || '';
      if (type === 'cashmemo') d.ref = v.ref || '';
      d.items = d.items.map((i) => ({ ...i, desc: String(i.desc || '').trim(), qty: num(i.qty) || 1, rate: num(i.rate) }));
      const saved = saveDoc(d);
      if (type === 'invoice' && !editing && num(v.paidNow) > 0) addDocPayment(saved, { amount: v.paidNow, mode: v.paidMode });
      if (from && from.type === 'estimate') { try { saveDoc({ ...from, status: 'converted', convertedTo: saved.id }); } catch { /* role cannot edit estimates */ } }
      toast(`${saved.no} saved`);
      go(`doc/${saved.id}`, { replace: true });
    } catch (err) { toast(err.message, 'err'); }
  };
}
